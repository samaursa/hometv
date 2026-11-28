import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { mkdir, readFile, stat } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { chromium } from "playwright-core";

const dist = resolve("dist");
await stat(resolve(dist, "sw.js"));
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json",
};
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, "http://localhost").pathname;
    if (!path.startsWith("/tv/")) throw Error();
    const file = resolve(dist, path.slice(4) || "index.html");
    if (!file.startsWith(dist + sep)) throw Error();
    res
      .writeHead(200, {
        "Content-Type": mime[extname(file)] || "application/octet-stream",
      })
      .end(await readFile(file));
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const candidates = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
let browser;
try {
  browser = await chromium.launch({
    executablePath: candidates.find((p) => p && existsSync(p)),
    headless: true,
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (process.env.CAPTURE_TV) await mkdir("test-results", { recursive: true });
  const base = "http://127.0.0.1:" + server.address().port + "/tv/";
  await page.goto(base);
  const focusKey = () =>
    page.evaluate(() => document.activeElement?.dataset.focus);
  await page.locator("[data-focus=country]").waitFor();
  assert.equal(await focusKey(), "country");
  if (process.env.CAPTURE_TV)
    await page.screenshot({ path: "test-results/setup.png" });
  await page.keyboard.press("ArrowDown");
  assert.notEqual(await focusKey(), "country");
  await page.locator("[data-focus=setup-back]").click();
  await page.locator("#home-apps").waitFor();
  if (process.env.CAPTURE_TV)
    await page.screenshot({ path: "test-results/home.png" });
  await page.locator("#home-apps").focus();
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(".app-shortcut").count(), 11);
  async function windowId(target) {
    const cdp = await context.newCDPSession(target);
    try { return (await cdp.send("Browser.getWindowForTarget")).windowId; }
    finally { await cdp.detach(); }
  }
  const homeWindow = await windowId(page);
  for (const id of [8, 119, 337]) {
    const key = "app-" + id;
    const tile = page.locator('[data-focus="' + key + '"]');
    const url = await tile.getAttribute("href");
    await context.route(url, route => route.fulfill({contentType:"text/html",body:"Provider window test"}));
    await tile.focus();
    const opened = context.waitForEvent("page");
    await page.keyboard.press("Enter");
    const child = await opened;
    await child.waitForURL(url);
    assert.notEqual(await windowId(child), homeWindow);
    assert.equal(await child.evaluate(() => window.opener), null);
    await child.close();
    assert.equal(await focusKey(), key);
    assert.equal(await page.locator(".app-shortcut").count(), 11);
  }
  console.log("Verified three separate Chrome windows and preserved launcher selection after closing each.");

  await page.keyboard.press("Escape");
  assert.equal(await focusKey(), "hero-apps");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  await context.setOffline(true);
  await page.reload();
  await page.locator("#home-apps").waitFor();
  await page.locator('[data-focus="nav-Streaming Apps"]').click();
  assert.ok(
    (await page.locator("a[target=_blank][href^=https]").count()) >= 11,
  );
  await page.keyboard.press("Home");
  await page.locator("#home-apps").waitFor();
  await context.setOffline(false);
  // Isolated fixtures exercise a large local library with no external accounts or network.
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open("hometv");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction("titles", "readwrite"),
        titles = tx.objectStore("titles");
      for (let i = 1; i <= 5000; i++)
        titles.put({
          id: "movie:" + i,
          tmdbId: i,
          kind: "movie",
          name: "Fixture " + i,
          date: "2024-01-01",
          synopsis: "Browser test fixture",
          poster: "",
          backdrop: "",
          genres: ["Drama"],
          runtime: 90,
          cast: [],
          language: "en",
          popularity: 5001 - i,
          tmdb: 7,
          tmdbVotes: 200,
          imdbId: "",
          imdb: i === 1 ? null : 8,
          imdbVotes: null,
          rt: null,
          meta: null,
          trailer: "",
          offers: [{ provider: 73, type: "ads" }],
          region: "CA",
          availabilityAt: Date.now(),
          added: Date.now(),
          detailsAt: Date.now(),
          ratingsAt: 0,
        });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.reload();
  await page.locator("#home-apps").waitFor();
  const start = Date.now();
  await page.locator('[data-focus="nav-Movies"]').click();
  const cards = page.locator(".poster-grid [data-title]");
  await cards.first().waitFor();
  assert.ok((await cards.count()) <= 60);
  const id = await cards.first().getAttribute("data-focus");
  await cards.first().focus();
  await page.keyboard.press("Enter");
  await page.locator("#watchlist").click();
  await page.keyboard.press("Escape");
  assert.equal(await focusKey(), id);
  await page.locator('[data-focus="nav-Watchlist"]').click();
  assert.equal(await cards.count(), 1);
  await page.locator('[data-focus="nav-Movies"]').click();
  const sort = page.locator("select[name=sort]");
  await sort.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  assert.equal(await sort.inputValue(), "imdb-desc");
  await page.keyboard.press("Escape");
  assert.ok(await page.locator(".catalog-title").isVisible());
  const input = page.locator("input[name=query]");
  await input.fill("Fixture 2999");
  await page.waitForFunction(
    () => document.querySelectorAll(".poster-grid [data-title]").length === 1,
  );
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  assert.match(await input.inputValue(), /299$/);
  await page.setViewportSize({ width: 1920, height: 1080 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  const apiContext = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
  });
  const live = await apiContext.newPage();
  const requested = [];
  await live.route("https://api.themoviedb.org/**", async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname.slice(3);
    requested.push(path);
    const film = {
      id: 901,
      title: "Integration Film",
      release_date: "2023-04-10",
      overview: "A catalog integration fixture.",
      vote_average: 7.4,
      vote_count: 100,
      popularity: 20,
      original_language: "en",
    };
    let data;
    if (path === "configuration") data = { images: {} };
    else if (path === "trending/movie/week" || path === "discover/movie")
      data = { page: 1, total_pages: 1, results: [film] };
    else if (path.startsWith("trending/") || path === "discover/tv")
      data = { page: 1, total_pages: 1, results: [] };
    else if (path === "movie/901")
      data = {
        ...film,
        runtime: 96,
        genres: [{ name: "Drama" }],
        videos: {
          results: [{ site: "YouTube", type: "Trailer", key: "abcdefghijk" }],
        },
        external_ids: { imdb_id: "tt1234567" },
      };
    else if (path === "movie/901/watch/providers")
      data = {
        results: {
          CA: { ads: [{ provider_id: 73 }], rent: [{ provider_id: 9 }] },
        },
      };
    else throw Error("Unexpected test API call " + path);
    await route.fulfill({
      json: data,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await live.goto(base);
  await live.locator("[data-focus=setup-back]").click();
  await live.locator('[data-focus="nav-Settings"]').click();
  await live
    .locator("[data-focus=tmdb]")
    .fill("00000000000000000000000000000000");
  await live.locator("[data-focus=test-connections]").click();
  await live.getByText(/TMDB connected/).waitFor();
  await live.locator("[data-focus=sync-now]").click();
  await live
    .getByText(/idle batch complete/i)
    .first()
    .waitFor();
  await live.locator('[data-focus="nav-Home"]').click();
  await live.locator('[data-focus="hero-details"]').click();
  await live.getByRole("heading", { name: "Integration Film" }).waitFor();
  assert.equal(
    await live.locator("[data-focus=trailer]").getAttribute("href"),
    "https://www.youtube.com/watch?v=abcdefghijk",
  );
  assert.equal(
    await live.locator("[data-open-provider]").first().getAttribute("href"),
    "https://tubitv.com/",
  );
  assert.ok(requested.includes("movie/901/watch/providers"));
  await apiContext.close();
  console.log(
    "Browser passed: setup credentials, connection test, incremental sync, Home rail, details, regional offer and trailer URL through the production UI with isolated API fixtures.",
  );
  assert.deepEqual(errors, []);
  console.log(
    "Browser passed: setup, directional selection, focus restoration, 11 shortcuts, persisted watchlist, offline subpath reload, text editing and bounded 5,000-title catalog. Browse flow " +
      (Date.now() - start) +
      " ms on test host.",
  );
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
