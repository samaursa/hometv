import type { Context } from "./context";
import { providers } from "./providers";
import { testKeys, usage } from "./catalog";
import "./setup.css";
import { validateImport } from "./preferences";
import { rails as railNames } from "./browse";
import { mountKeyBackup } from "../iwa/key-backup-ui.js";

let step = 0;
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  cls = "",
): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function button(text: string, key: string, action: () => unknown) {
  const n = el("button", text);
  n.dataset.focus = key;
  n.type = "button";
  n.onclick = () => {
    Promise.resolve()
      .then(action)
      .catch((e) =>
        alert(
          e instanceof Error ? e.message : "Unable to complete this action.",
        ),
      );
  };
  return n;
}
function link(text: string, url: string) {
  const n = el("a", text);
  n.href = url;
  n.target = "_blank";
  n.rel = "noopener noreferrer";
  n.dataset.focus = `link-${text}`;
  return n;
}
function panel(parent: HTMLElement, title: string, description = "") {
  const n = el("section", "", "settings-panel");
  n.append(el("h2", title));
  if (description) n.append(el("p", description));
  parent.append(n);
  return n;
}
function persist(ctx: Context) {
  return ctx
    .save()
    .catch((e) =>
      ctx.notice(e instanceof Error ? e.message : "Could not save settings."),
    );
}
function countries(parent: HTMLElement, ctx: Context) {
  const label = el("label", "Your country", "settings-field");
  const input = el("input");
  input.value = ctx.config.region;
  input.maxLength = 2;
  input.pattern = "[A-Za-z]{2}";
  input.setAttribute("aria-label", "Two-letter country code");
  input.dataset.focus = "country";
  input.onchange = () => {
    if (!/^[a-z]{2}$/i.test(input.value)) {
      ctx.notice("Enter a two-letter country code, such as CA.");
      input.value = ctx.config.region;
      return;
    }
    ctx.config.region = input.value.toUpperCase();
    void persist(ctx);
  };
  label.append(input);
  parent.append(
    label,
    el(
      "p",
      "Canada (CA) is the default. You can use another two-letter country code; service availability varies.",
      "settings-small",
    ),
  );
}
function providerPicker(parent: HTMLElement, ctx: Context) {
  const grid = el("div", "", "settings-grid");
  for (const p of providers) {
    const b = button(
      `${ctx.config.providers.includes(p.id) ? "✓  " : ""}${p.name}`,
      `provider-${p.id}`,
      () => {
        ctx.config.providers = ctx.config.providers.includes(p.id)
          ? ctx.config.providers.filter((id) => id !== p.id)
          : [...ctx.config.providers, p.id];
        void persist(ctx);
        ctx.refresh();
      },
    );
    b.className = "settings-provider";
    b.setAttribute("aria-pressed", String(ctx.config.providers.includes(p.id)));
    const dot = el("span", "", "provider-dot");
    dot.style.background = p.color;
    b.prepend(dot);
    grid.append(b);
  }
  parent.append(grid);
}
function credentials(parent: HTMLElement, ctx: Context) {
  for (const [key, title, url] of [
    [
      "tmdb",
      "TMDB API read access token or API key",
      "https://www.themoviedb.org/settings/api",
    ],
    ["omdb", "OMDb API key (optional)", "https://www.omdbapi.com/apikey.aspx"],
    ["watchmode", "Watchmode key for Canadian title links (optional)", "https://api.watchmode.com/requestApiKey/"],
  ] as const) {
    const label = el("label", title, "settings-field"),
      input = el("input");
    input.type = "password";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = ctx.config[key] ?? "";
    input.dataset.focus = key;
    input.onchange = () => {
      ctx.config[key] = input.value.trim();
      void persist(ctx);
    };
    label.append(input);
    parent.append(label, link(`Get ${key.toUpperCase()} credentials`, url));
  }
  parent.append(
    el(
      "p",
      "Credentials stay in this browser and go only to their API. Use the separate encrypted backup to move these keys to another HomeTV installation.",
      "settings-small",
    ),
  );
  const check = el("label", "", "settings-small");
  const input = el("input");
  input.type = "checkbox";
  input.checked = !!ctx.config.omdbIndexAllowed;
  input.dataset.focus = "omdb-index-permission";
  input.onchange = () => {
    ctx.config.omdbIndexAllowed = input.checked;
    void persist(ctx);
  };
  check.append(
    input,
    document.createTextNode(
      " I have written OMDb permission to build an indexed ratings catalog.",
    ),
  );
  parent.append(
    check,
    el(
      "p",
      "Without this permission, OMDb lookups are limited to individual title details.",
      "settings-small",
    ),
  );
  const out = el("p", "", "settings-status");
  parent.append(
    button("Test TMDB and OMDb", "test-connections", async () => {
      out.textContent = "Testing…";
      try {
        out.textContent = await testKeys(ctx.config);
      } catch {
        out.textContent =
          "Connection failed. Check your key, network and API account, then try again.";
      }
    }),
    out,
  );
}
function numeric(
  parent: HTMLElement,
  ctx: Context,
  label: string,
  key:
    | "scale"
    | "repeatMs"
    | "metadataDays"
    | "availabilityDays"
    | "ratingsDays"
    | "maxTitles",
  min: number,
  max: number,
  increment = 1,
) {
  const wrap = el("label", label, "settings-field"),
    input = el("input");
  input.type = "number";
  input.min = String(min);
  input.max = String(max);
  input.step = String(increment);
  const target = key === "scale" || key === "repeatMs" ? ctx.prefs : ctx.config;
  input.value = String((target as unknown as Record<string, number>)[key]);
  input.dataset.focus = key;
  input.onchange = () => {
    const val = Number(input.value);
    if (!Number.isFinite(val) || val < min || val > max) {
      ctx.notice(`Choose a value from ${min} to ${max}.`);
      return;
    }
    (target as unknown as Record<string, number>)[key] = val;
    void persist(ctx);
    if (key === "scale") ctx.refresh();
  };
  wrap.append(input);
  parent.append(wrap);
}
function display(parent: HTMLElement, ctx: Context) {
  numeric(
    parent,
    ctx,
    "Display scale (1 = standard)",
    "scale",
    0.75,
    1.5,
    0.05,
  );
  numeric(
    parent,
    ctx,
    "Remote repeat interval (milliseconds)",
    "repeatMs",
    90,
    500,
    10,
  );
  parent.append(
    el(
      "p",
      "Use arrows to move between the targets. Enter selects. Escape returns. Home returns here only while HomeTV has focus.",
      "settings-small",
    ),
  );
  const test = el("div", "", "remote-test");
  for (const [i, text] of [
    "↖",
    "↑",
    "↗",
    "←",
    "OK",
    "→",
    "↙",
    "↓",
    "↘",
  ].entries())
    test.append(
      button(text, `remote-test-${i}`, () =>
        ctx.notice(`Remote target ${i + 1} selected`),
      ),
    );
  parent.append(test);
}
function finish(ctx: Context, sync = false) {
  ctx.prefs.setup = true;
  void ctx
    .save()
    .then(() => {
      ctx.go("Home");
      if (sync) void ctx.runSync();
    })
    .catch(() => ctx.notice("Could not save setup."));
}

function backups(parent: HTMLElement, ctx: Context) {
  parent.append(
    button("Export preferences", "export", () => {
      const {
        region,
        providers,
        metadataDays,
        availabilityDays,
        ratingsDays,
        maxTitles,
      } = ctx.config;
      const data = {
        app: "HomeTV",
        version: 1,
        config: {
          region,
          providers,
          metadataDays,
          availabilityDays,
          ratingsDays,
          maxTitles,
        },
        prefs: { ...ctx.prefs },
      };
      const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      );
      const a = el("a");
      a.href = url;
      a.download = "hometv-preferences.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }),
  );
  const input = el("input");
  input.type = "file";
  input.accept = "application/json,.json";
  input.dataset.focus = "import-file";
  input.setAttribute("aria-label", "Import HomeTV preference backup");
  input.onchange = async () => {
    try {
      const f = input.files?.[0];
      if (!f) return;
      if (f.size > 2000000)
        throw new Error("Backup must be smaller than 2 MB.");
      const data = validateImport(JSON.parse(await f.text()));
      Object.assign(ctx.prefs, data.prefs);
      Object.assign(ctx.config, data.config);
      await ctx.save();
      ctx.notice("Preferences imported. API credentials preserved.");
      ctx.refresh();
    } catch (e) {
      ctx.notice(e instanceof Error ? e.message : "Invalid backup.");
    }
  };
  parent.append(
    input,
    el(
      "p",
      "Import replaces your lists and display preferences. API keys and permission to index OMDb are excluded. Catalog metadata is downloaded again when needed.",
      "settings-small",
    ),
  );
}
export function renderSetup(ctx: Context) {
  const root = el("div", "", "settings-screen");
  ctx.root.append(root);
  if (ctx.page === "Streaming Apps") {
    root.append(
      el("h1", "Your streaming apps", "settings-heading"),
      el(
        "p",
        "Choose a service to open its official website.",
        "settings-lead",
      ),
    );
    const grid = el("div", "", "settings-grid");
    for (const p of providers) {
      const a = link("", p.url);
      a.className = "app-shortcut";
      a.dataset.focus = `app-${p.id}`;
      a.style.setProperty("--app-color", p.color);
      a.append(
        el(
          "span",
          p.name === "Netflix"
            ? "N"
            : p.name === "Prime Video"
              ? "prime"
              : p.name === "Disney+"
                ? "Disney+"
                : p.name.slice(0, 2),
          "app-monogram",
        ),
        el("span", p.name),
        el(
          "small",
          ctx.config.providers.includes(p.id)
            ? "Selected service ↗"
            : "Official website ↗",
        ),
      );
      grid.append(a);
    }
    root.append(
      grid,
      el(
        "p",
        "Netflix, Prime Video and Disney+ open in separate windows. Close the streaming window with Ctrl+W. If needed, use Alt+Tab to return to HomeTV.",
        "settings-lead",
      ),
      button("Manage providers", "manage-providers", () => ctx.go("Settings")),
    );
    return;
  }
  const wizard = ctx.page === "Setup";
  root.append(
    el("h1", wizard ? "Set up HomeTV" : "Settings", "settings-heading"),
  );
  if (wizard)
    root.append(
      el(
        "p",
        "Choose where you watch and which services to include.",
        "settings-lead",
      ),
    );
  if (wizard) {
    const stages = [
      "Country",
      "Services",
      "Connections",
      "Display & remote",
      "Ready to watch",
    ];
    const progress = el("div", "", "setup-progress");
    stages.forEach((_, i) =>
      progress.append(el("span", "", i <= step ? "done" : "")),
    );
    root.append(progress);
    const section = panel(
      root,
      `${step + 1} / ${stages.length} · ${stages[step]}`,
    );
    if (step === 0) countries(section, ctx);
    if (step === 1) providerPicker(section, ctx);
    if (step === 2) credentials(section, ctx);
    if (step === 3) display(section, ctx);
    if (step === 4) {
      section.append(
        el(
          "p",
          "Start a catalog sync with your TMDB credentials, or jump straight to the streaming apps. You can finish setup at any time.",
        ),
        button("Install HomeTV", "install-setup", () => ctx.install()),
        el(
          "p",
          "If no install prompt appears, use Chrome → Cast, save, and share → Install page as app.",
          "settings-small",
        ),
        button("Sync & start watching", "sync-start", () => finish(ctx, true)),
      );
    }
    const footer = el("div", "", "setup-footer");
    footer.append(
      button(step ? "Back" : "Skip setup", `setup-back`, () => {
        if (step) {
          step--;
          ctx.refresh();
        } else finish(ctx);
      }),
    );
    footer.append(
      button(step === 4 ? "Open HomeTV" : "Continue", "setup-next", () => {
        if (step === 4) finish(ctx);
        else {
          step++;
          ctx.refresh();
        }
      }),
    );
    root.append(footer);
    return;
  }
  countries(panel(root, "Region"), ctx);
  providerPicker(
    panel(
      root,
      "Your services",
      "Select subscriptions you already have and free services you want to discover. Rentals and purchases are excluded by default.",
    ),
    ctx,
  );
  credentials(panel(root, "API connections"), ctx);
  mountKeyBackup(panel(root, "Encrypted API-key backup", "Move your saved Watchmode, TMDB and OMDb keys to HomeTV Library with one passphrase."), {
    readKeys: () => ({
      ...(ctx.config.watchmode && { watchmode: ctx.config.watchmode }),
      ...(ctx.config.tmdb && { tmdb: ctx.config.tmdb }),
      ...(ctx.config.omdb && { omdb: ctx.config.omdb }),
    }),
  });
  display(panel(root, "Display & remote"), ctx);
  const sync = panel(
    root,
    "Catalog & synchronization",
    "Coverage grows incrementally while HomeTV is open. Availability can change; always confirm the provider’s offer.",
  );
  const stats = el(
    "p",
    `${ctx.titles.length} cached titles · ${ctx.titles.filter((t) => t.imdb !== null).length} with IMDb · ${ctx.titles.filter((t) => t.rt !== null).length} with Rotten Tomatoes`,
    "settings-status",
  );
  stats.dataset.syncCounts = "";
  const status = el("p", ctx.status, "settings-status");
  status.dataset.syncStatus = "";
  sync.append(stats, status);
  const quota = el("p", "Loading request usage…", "settings-small");
  quota.dataset.syncUsage = "";
  sync.append(quota);
  void usage()
    .then((s) => {
      quota.textContent = s;
    })
    .catch(() => {
      quota.textContent = "Request usage unavailable.";
    });
  const fields = el("div", "", "settings-controls");
  numeric(fields, ctx, "Metadata expiry (days)", "metadataDays", 1, 365);
  numeric(fields, ctx, "Availability expiry (days)", "availabilityDays", 1, 90);
  numeric(fields, ctx, "Ratings expiry (days)", "ratingsDays", 1, 365);
  numeric(fields, ctx, "Maximum cached titles", "maxTitles", 100, 20000, 100);
  sync.append(
    fields,
    button("Sync catalog", "sync-now", () => ctx.runSync()),
    button("Clear downloaded catalog", "clear-cache", () => {
      if (
        confirm(
          "Clear downloaded catalog metadata? Your lists and API keys will stay.",
        )
      )
        return ctx.resetCache();
    }),
  );
  const rails = panel(
    root,
    "Home screen rails",
    "Reorder or hide rows to make Home yours.",
  );
  const ordered = [
    ...ctx.prefs.rails,
    ...railNames.filter((n) => !ctx.prefs.rails.includes(n)),
  ];
  ordered.forEach((name, i) => {
    const row = el("div", "", "rail-setting");
    row.append(
      el("strong", name),
      button(
        ctx.prefs.hidden.includes(name) ? "Show" : "Hide",
        `rail-hide-${name}`,
        () => {
          ctx.prefs.hidden = ctx.prefs.hidden.includes(name)
            ? ctx.prefs.hidden.filter((s) => s !== name)
            : [...ctx.prefs.hidden, name];
          void persist(ctx);
          ctx.refresh();
        },
      ),
    );
    for (const [d, label] of [
      [-1, "↑"],
      [1, "↓"],
    ] as const) {
      const b = button(label, `rail-move-${d}-${name}`, () => {
        const next = [...ordered];
        [next[i], next[i + d]] = [next[i + d], next[i]];
        ctx.prefs.rails = next;
        void persist(ctx);
        ctx.refresh();
      });
      b.disabled = i + d < 0 || i + d >= ordered.length;
      b.setAttribute("aria-label", `Move ${name} ${d < 0 ? "up" : "down"}`);
      row.append(b);
    }
    rails.append(row);
  });
  backups(panel(root, "Your data"), ctx);
  const app = panel(root, "HomeTV on your television");
  app.append(
    button("Enter fullscreen", "fullscreen", async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        ctx.notice(
          "Fullscreen unavailable. Use your keyboard or Chrome menu to enter fullscreen.",
        );
      }
    }),
    button("Install HomeTV", "install", () => ctx.install()),
    button("Run setup again", "run-setup", () => {
      step = 0;
      ctx.go("Setup");
    }),
    el(
      "p",
      "Pair your Android Bluetooth HID keyboard in ChromeOS Bluetooth settings. HomeTV cannot control the remote while another website has focus. Use Alt + Tab to return from playback.",
      "settings-small",
    ),
  );
  const credit = panel(root, "Sources & acknowledgments");
  const logo = el("img");
  logo.src = `${import.meta.env.BASE_URL}tmdb.svg`;
  logo.alt = "TMDB";
  logo.className = "attribution-logo";
  credit.append(
    logo,
    el(
      "p",
      "This product uses the TMDB API but is not endorsed or certified by TMDB.",
    ),
    link("TMDB", "https://www.themoviedb.org/"),
    el("p", "Streaming availability data supplied by JustWatch through TMDB."),
    link("JustWatch", "https://www.justwatch.com/ca"),
    el(
      "p",
      "External ratings supplied by OMDb, licensed under CC BY-NC 4.0. Unavailable scores remain unavailable.",
    ),
    link("OMDb", "https://www.omdbapi.com/"),
    link("CC BY-NC 4.0", "https://creativecommons.org/licenses/by-nc/4.0/"),
  );
}
