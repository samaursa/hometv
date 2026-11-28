# HomeTV

A small, static, television-friendly discovery app and launcher. HomeTV opens official streaming websites in your existing Chrome session. It does not play protected video, handle streaming passwords, or track playback progress. “Recently Opened” records titles opened through a provider shortcut on the details screen, not viewing history.

## Try the HomeTV Chrome extension

The unpacked extension includes HomeTV itself and runs in a regular Chrome window. On the Alienware, extract the release ZIP to a permanent folder in Files. Open `chrome://extensions`, enable the **Developer mode** toggle on that page, select **Load unpacked**, and choose the extracted folder containing `manifest.json`. Open **HomeTV Companion** from Chrome's Extensions menu. The packaged app needs no local web server and uses its own local catalog and credentials. Websites opened by the extension use your existing Chrome profile. On a managed device, local extension installation may require administrator approval.

1. Select **Skip setup** and try one of the three Canadian movie links on Home. Each leads to an official title page. Confirm playback and the terms of the offer inside your subscription. A provider can ask you to pick a profile or press Play.
2. Map the phone remote's Back button to **Ctrl+Shift+Y**. Check the assignment at `chrome://extensions/shortcuts` if Chrome or another extension already owns it. The extension also accepts Backspace or a browser Back key when delivered to a provider page outside an editing field. The dedicated shortcut works at the browser level, including while editing on the page. A phone app that sends Android's local Back action instead of a Bluetooth HID key needs its mapping changed.
3. For your catalog, select your subscriptions and sync with TMDB. For automatic Canadian subscription title links, enter a free Watchmode key with Canada enabled in Settings. **Watch now** opens an unambiguous included service. When several services qualify, choose one under **Open this title**. A missing link prompts for the official movie or series URL, which you can paste and save locally. A saved URL identifies the destination you chose; the provider determines entitlement. Automatic lookup uses the current title and region and never guesses a provider ID.
4. The extension opens a provider tab in the same window. HomeTV retains the originating poster, including search results and scroll position. Closing the provider tab or pressing the assigned remote shortcut brings the HomeTV tab forward. Use Chrome's window fullscreen control on the TV. Normal provider tabs opened independently keep their own Back behavior.

For development, use `npm run build:extension` and load `build/homeTV-extension` unpacked. The same extension can serve the preview at `http://127.0.0.1:4173` or `http://localhost:4173` in a regular Chrome window. Reload the extension after rebuilding. `npm run test:extension` uses the compiled package, an isolated temporary profile and test provider pages; set `CHROME_PATH` to full Chrome for Testing or Chromium. Use the same extracted directory for upgrades to preserve the unpacked extension's local identity.

## HomeTV Library

The `iwa/` directory contains the signed Chrome Isolated Web App's source. It keeps streaming sessions in Chrome, shares the catalog cache through a connected Drive folder, and syncs My List, watched, and hidden titles. The API-key backup is a separate passphrase-encrypted file.

Generate the full search and origin indexes locally before packaging the IWA for personal use:

```sh
python scripts/build-imdb-index.py --download
python scripts/build-origin-index.py /path/to/wikidata-origins.tsv
```

The Wikidata query is in `scripts/build-origin-index.py`. The generated indexes are local build inputs. Follow the [IMDb dataset terms](https://help.imdb.com/article/imdb/general-information/can-i-use-imdb-data-in-my-software/G5JTRESSHJBBHTGX).

## Run locally

Use Node.js 22.12 or later and npm:

```sh
npm ci
npm run dev
npm test
npm run build
npm run test:browser
npm run preview
```

The browser integration check needs a locally installed Chrome/Chromium browser; see the test script for browser discovery/override support. The build writes `dist/`. Localhost supports service workers; deployed sites need HTTPS. Development mode does not provide the production offline cache.

There is no runtime server, container, or database service. IndexedDB stores catalog records, sync cursors, settings and personal lists. Credentials are local to the browser profile and origin. They are available to scripts on that origin: deploy to a trusted host and avoid sharing the profile. Preference backups exclude API credentials and the OMDb indexing permission.

## First setup

Choose your two-letter country code (Canada, `CA`, by default), select your subscribed and free providers, add API credentials if desired, then test display scale and arrow navigation. You may skip setup and immediately use Streaming Apps. Settings can reopen the wizard.

1. Create a [TMDB account and request a personal API key](https://www.themoviedb.org/settings/api). Enter its API key or API read access token. Read [TMDB's API documentation](https://developer.themoviedb.org/docs/getting-started) and accept the applicable terms. HomeTV uses TMDB metadata, images and regional watch-provider information.
2. Optionally request an [OMDb free key](https://www.omdbapi.com/apikey.aspx) and activate the emailed key. The signup currently states a 1,000-request daily limit. HomeTV keeps a conservative local budget; usage elsewhere is invisible to this app. See [API.md](API.md) for the verified restrictions and caching policy.
3. Keep OMDb indexing permission disabled unless OMDb has given you written permission to build an indexed ratings catalog. By default, ratings enrichment is a single-title lookup when opening details. Scores that have not been fetched remain unavailable; IMDb, Rotten Tomatoes, Metacritic and TMDB scores are separate.
4. Test API connections on the actual hosting origin. This performs real requests from the browser and confirms CORS for those credentials at that moment. It does not guarantee future API policy or network availability.

No credentials ship in the source or production bundle. API calls necessarily send your supplied credential to its API over HTTPS. Do not add tokens to source, deployment environment variables or public build files.

## Hosting for free

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) serves static files and is available for public repositories on GitHub Free. Publish the contents of `dist/` through a Pages Actions workflow or your preferred static host. The Vite build uses relative asset URLs (`base: './'`), so the same `dist/` can be served from a domain root or a project subdirectory. Keep all generated files together and serve the manifest and service worker beside the app. Open the deployed URL, install, then verify an offline reload after the first successful online visit. Changing origin creates a new local store; export personal lists before moving hosts.

## ChromeOS Flex on the television

Open the HTTPS site in Chrome. Use HomeTV's Install button when Chrome offers an install prompt. Otherwise Chrome's menu offers **Cast, save, and share → Install page as app…**; some sites also show an address-bar install icon. Launch HomeTV from the system launcher or pin it to the shelf. These are [Google's documented web-app installation options](https://support.google.com/chromebook/answer/9658361?hl=en).

The installed app opens in its own window. Use HomeTV's fullscreen control or the OS fullscreen shortcut available on your keyboard. Display scaling in Settings changes the app's readable size. Adjust the television to fit the HDMI image without overscan. Exact function-key behavior differs on external keyboards and Flex hardware.

On the Android phone, use a Bluetooth HID keyboard/mouse app that supports your phone. On Flex, open Bluetooth settings, pair the phone's keyboard device and approve the pairing code. No Android app runs on Flex itself. The phone must actually expose keyboard HID: an app that requires a proprietary Windows helper will not work with this static PWA. Phone and Bluetooth compatibility need testing on the actual devices.

Arrows move focus. Enter selects. On a dropdown, press Enter to adjust its value with the arrows, then Enter or Escape to leave adjustment mode. Escape and Backspace go back outside text fields. Home opens HomeTV's Home screen while the app has focus. Page Up/Down browse rapidly. Space selects focused buttons outside text entry. Gamepad D-pad/stick navigation is available when the browser exposes a connected gamepad. Mouse/touchpad use also works. Browser-owned controls such as file pickers and confirmation dialogs use their normal keyboard behavior.

## Return after watching

In the standalone web launcher, Netflix, Prime Video and Disney+ request a separate, screen-sized Chrome window using your existing provider login. Allow pop-ups for HomeTV if Chrome prompts. Close the provider window with **Ctrl+W** (exit video fullscreen first if needed). HomeTV keeps the screen and selection you launched from. Chrome and the OS choose which window receives focus after closing. If another window comes forward, use **Alt+Tab** to return. Other services open in a separate tab. These provider windows use the official websites, and Chrome controls their window decorations.

Provider launches use official homepages where a verified title link is unavailable. Search for the title inside that service. A homepage launch is deliberately not presented as a guaranteed direct playback link. Subscriptions, add-on channels, plan restrictions, DRM support and offer expiry must be checked on the provider website. Prime Video subscription results exclude separately paid rental/purchase offers by default; a provider's website can still promote extra-cost content. Prime uses Canadian TMDB ID 119; the verified regional ID 9 is normalized to the same service. Netflix Kids (175) and Netflix with Ads (1796) normalize to Netflix (8). Discovery queries preserve the configured watch region and merge these aliases. These are service-level groups: HomeTV does not know your plan or guarantee that every grouped title works on that plan. Amazon Video store ID 10 and channel subscriptions are separate and are not treated as Prime-included. Prime-with-Ads ID 2100 is omitted pending verification in an official regional API response; this may leave some ad-plan listings undiscovered.

## Catalog, offline use and limits

HomeTV builds a partial regional catalog across incremental pages while open and idle. It does not claim exhaustive coverage. Metadata, availability and ratings have separate expiration settings. Sync cursors persist so later sessions can continue. API outages leave cached titles usable. A browser can suspend the app; indefinite background sync is not assumed.

The service worker caches the application shell. IndexedDB keeps downloaded metadata available offline. Artwork uses the browser-managed HTTP cache and may be unavailable offline. Remote search, API refreshes and streaming playback need the network. Browser storage can be evicted, and uninstalling with data removal deletes local lists and credentials. Use Settings → Export preferences to keep backups. Import validates the backup and replaces personal lists and non-secret settings; it preserves the current API credentials.

Settings reports cached-title and ratings counts, freshness, local request usage, last completed sync batch and progress. Local API counters do not include other devices or apps using the same key. Ratings and provider data can be missing, delayed or incorrect. Watchmode title links are optional in extension mode. The app does not download bulk IMDb datasets. No provider scraping or undocumented playback integration is used.

The Alienware M11x R3's graphics, HDMI/audio, suspend, Bluetooth, DRM and high-resolution playback must be tested physically. [Google guarantees ChromeOS Flex behavior only for certified models and documents hardware and keyboard differences](https://support.google.com/chromeosflex/answer/11542901?hl=en). This implementation does not establish certification or streaming-service compatibility for that 2011 laptop. It requires no Linux development environment, native daemon or Google Play installation.

## Data credits

This product uses the TMDB API but is not endorsed or certified by TMDB. The Settings screen displays the approved TMDB logo. See [TMDB](https://www.themoviedb.org/).

Streaming availability is supplied by **JustWatch** through TMDB. [TMDB requires JustWatch attribution and explains that the watch-provider endpoint does not supply full provider deep links](https://developer.themoviedb.org/reference/movie-watch-providers). [JustWatch Canada](https://www.justwatch.com/ca).

External ratings are supplied by [OMDb](https://www.omdbapi.com/), whose published content license is [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). HomeTV is for personal noncommercial use. IMDb, Rotten Tomatoes, Metacritic and streaming-service names remain their respective owners' marks.

See [ARCHITECTURE.md](ARCHITECTURE.md) for module boundaries and [API.md](API.md) for integration evidence and restrictions.


Provider ID verification uses [TMDB’s published OpenAPI movie-provider response example](https://developer.themoviedb.org/openapi/tmdb-api.json), checked November 25, 2026. This static example establishes the listed mappings, not current completeness of a region’s catalog.





