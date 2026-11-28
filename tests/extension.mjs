import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { chromium } from "playwright-core";

// Run npm run build:extension first. CHROME_PATH must point to full Chromium or
// Chrome for Testing: branded Chrome ignores --load-extension on recent builds.
const extension = resolve(process.env.HOMETV_EXTENSION_PATH || "build/homeTV-extension");
await stat(join(extension, "manifest.json"));
const executablePath = process.env.CHROME_PATH || chromium.executablePath();
assert.ok(existsSync(executablePath), "Install full Chromium or set CHROME_PATH to Chrome for Testing");
const profile = await mkdtemp(join(tmpdir(), "hometv-extension-e2e-"));
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    args: ["--headless=new", `--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    viewport: { width: 1280, height: 720 },
    serviceWorkers: "allow",
  });
  context.setDefaultTimeout(15000);
  let worker = context.serviceWorkers()[0] || await context.waitForEvent("serviceworker");
  const extensionId = new URL(worker.url()).host;
  assert.match(worker.url(), /^chrome-extension:\/\//, "Unpacked extension actually loaded");
  const requested = [];
  const films = [901, 902].map((id) => ({
    id, title: `Extension Film ${id}`, release_date: "2023-04-10",
    overview: "An isolated production-flow fixture.", vote_average: 7.4,
    vote_count: 100, popularity: 1000 - id, original_language: "en",
  }));
  await context.route("https://api.themoviedb.org/**", async (route) => {
    const path = new URL(route.request().url()).pathname.slice(3);
    requested.push(path);
    let data;
    if (path === "configuration") data = { images: {} };
    else if (path === "trending/movie/week" || path === "discover/movie")
      data = { page: 1, total_pages: 1, results: films };
    else if (path.startsWith("trending/") || path === "discover/tv")
      data = { page: 1, total_pages: 1, results: [] };
    else if (/^movie\/90[12]$/.test(path)) data = {
      ...films.find(f => path.endsWith(String(f.id))), runtime: 96,
      genres: [{ name: "Drama" }], videos: { results: [] },
      external_ids: { imdb_id: "tt1234567" },
    };
    else if (/^movie\/90[12]\/watch\/providers$/.test(path))
      data = { results: { CA: { flatrate: [{ provider_id: 8 }] } } };
    else throw Error("Unexpected TMDB request " + path);
    await route.fulfill({ json: data, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  const watchmodeRequests = [];
  await context.route("https://api.watchmode.com/**", route => {
    const url = new URL(route.request().url());
    watchmodeRequests.push(url.pathname);
    assert.equal(url.searchParams.get("regions"), "CA");
    assert.equal(url.searchParams.get("apiKey"), "isolated-fixture-key");
    return route.fulfill({ json: [{ region: "CA", type: "sub", web_url: "https://www.netflix.com/title/87654321" }], headers: { "Access-Control-Allow-Origin": "*" } });
  });
  let providerUrl = "https://www.netflix.com/title/12345678";
  await context.route("https://www.netflix.com/**", route => route.fulfill({
    contentType: "text/html", body: "<!doctype html><title>Fixture provider</title><h1>Provider fixture</h1><input aria-label='Provider search'>",
  }));
  for (const origin of ["https://www.primevideo.com/**", "https://www.disneyplus.com/**"])
    await context.route(origin, route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Fixture provider</title><h1>Provider fixture</h1>" }));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`chrome-extension://${extensionId}/app/index.html`);
  await page.locator("[data-focus=setup-back]").click();
  for (const id of [8, 119, 337]) {
    const tile = page.locator(`.app-tile[data-focus="try-${id}"]`);
    const opened = context.waitForEvent("page");
    await tile.click();
    const provider = await opened;
    await provider.waitForLoadState("domcontentloaded");
    const cdp = await context.newCDPSession(provider);
    const providerWindow = (await cdp.send("Browser.getWindowForTarget")).windowId;
    await cdp.detach();
    const homeCdp = await context.newCDPSession(page);
    assert.equal(providerWindow, (await homeCdp.send("Browser.getWindowForTarget")).windowId);
    await homeCdp.detach();
    await provider.locator("h1").waitFor();
    const closed = provider.waitForEvent("close");
    await provider.keyboard.press(process.env.HOMETV_TEST_ACCELERATOR && id === 8 ? "Control+Shift+Y" : "Backspace");
    await closed;
    assert.equal(await worker.evaluate(async homeUrl => (await chrome.tabs.query({ active: true })).some(tab => tab.url === homeUrl), page.url()), true);
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.focus), `try-${id}`);
  }
  await page.locator('[data-focus="nav-Settings"]').click();
  await page.locator("[data-focus=provider-8]").click();
  await page.locator("[data-focus=tmdb]").fill("00000000000000000000000000000000");
  await page.locator("[data-focus=watchmode]").fill("isolated-fixture-key");
  await page.locator("[data-focus=test-connections]").click();
  await page.getByText(/TMDB connected/).waitFor();
  await page.locator("[data-focus=sync-now]").click();
  await page.getByText(/idle batch complete/i).first().waitFor();
  await page.locator('[data-focus="nav-Movies"]').click();
  let card = page.locator('.poster-grid [data-title="movie:902"]');
  await card.waitFor();
  let posterFocus = await card.getAttribute("data-focus");
  async function windowId(target) {
    const cdp = await context.newCDPSession(target);
    try { return (await cdp.send("Browser.getWindowForTarget")).windowId; }
    finally { await cdp.detach(); }
  }
  const originalWindow = await windowId(page);
  async function openDetails() {
    const titleId = (await card.getAttribute("data-title")).split(":")[1];
    await card.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: "Extension Film " + titleId, exact: true }).waitFor();
  }
  await openDetails();
  await page.locator(".title-links p").filter({ hasText: /Paste this title|HomeTV can look up/ }).waitFor();
  assert.equal(await page.locator("#title-link-provider").inputValue(), "8");
  await page.locator("#title-link-url").fill(providerUrl);
  await page.locator("#save-title-link").click();
  await page.getByText("Title link saved.", { exact: true }).waitFor();
  async function launch() {
    const next = context.waitForEvent("page");
    await page.locator("#watch-now").click();
    const provider = await next;
    await provider.waitForURL(providerUrl);
    assert.equal(await windowId(provider), originalWindow, "Provider shares HomeTV Chrome window");
    assert.equal(page.isClosed(), false, "Original HomeTV tab retained");
    await card.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.dataset.focus), posterFocus,
      "Launch restores exact originating poster in retained tab");
    return provider;
  }
  let provider = await launch();
  // A normal edit key must remain usable in provider text fields.
  await provider.getByRole("textbox").fill("abc");
  await provider.keyboard.press("Backspace");
  assert.equal(await provider.getByRole("textbox").inputValue(), "ab");
  assert.equal(provider.isClosed(), false);
  await provider.locator("h1").click();
  const closedByBack = provider.waitForEvent("close");
  await provider.keyboard.press("Backspace");
  await closedByBack;
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.focus), posterFocus);
  assert.equal(await worker.evaluate(async homeUrl => (await chrome.tabs.query({ active: true })).some(tab => tab.url === homeUrl), page.url()), true, "Back activates original HomeTV tab");
  await openDetails();
  provider = await launch();
  await provider.close();
  assert.equal(await worker.evaluate(async homeUrl => (await chrome.tabs.query({ active: true })).some(tab => tab.url === homeUrl), page.url()), true, "Direct provider close activates original HomeTV tab");
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.focus), posterFocus);
  card = page.locator('.poster-grid [data-title="movie:901"]');
  posterFocus = await card.getAttribute("data-focus");
  providerUrl = "https://www.netflix.com/title/87654321";
  await openDetails();
  await page.locator(".title-links p").filter({ hasText: /HomeTV can look up/ }).waitFor();
  assert.equal(await page.locator("#title-link-url").inputValue(), "", "Automatic lookup starts without a saved URL");
  provider = await launch();
  const automaticClosed = provider.waitForEvent("close");
  await provider.keyboard.press("Backspace");
  await automaticClosed;
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.focus), posterFocus);
  assert.equal(await worker.evaluate(async homeUrl => (await chrome.tabs.query({ active: true })).some(tab => tab.url === homeUrl), page.url()), true);
  assert.deepEqual(watchmodeRequests, ["/v1/title/movie-901/sources/"]);
  assert.ok(requested.includes("movie/902/watch/providers"));
  assert.deepEqual(errors, []);
  console.log("Extension E2E passed: compiled packaged HomeTV, real unpacked extension, production Settings/sync/Movies/Details, saved title URL, automatic Canadian Watchmode lookup, three keyless trials, same Chrome window, original poster restoration, editable-field Backspace, provider Backspace return, and direct provider close. Isolated profile; fixture provider only.");
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
