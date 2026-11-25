# Implementation plan

1. Establish the Vite and TypeScript shell, directional remote navigation, focus restoration and provider directory. The no-key path must launch official services immediately.
2. Add the IndexedDB schema, local profile, API adapters, request accounting and interruptible synchronization. Verify failure and resume paths with deterministic responses.
3. Connect cached data to TV rails, filtered catalog windows, detail pages, provider selection and personal lists. Preserve unknown values and distinguish regional offer types.
4. Add the setup wizard, display and sync preferences, validated backups and offline installation. Build relative to the current directory for static project hosting.
5. Exercise the compiled app in Chromium at television resolutions. Verify keyboard navigation, offline reload, persistent state, bounded poster rendering and production bundle size.

# Architecture

**Shell and input.** The entry point in `src/main.ts` owns the active screen, back stack, per-screen focus memory, installation prompt and idle scheduling. `src/remote.ts` maps HID and standard gamepad controls onto visible elements. The gamepad timer runs only with a connected controller and an active app.

**Discovery.** The catalog adapter combines movie/TV discover pages, weekly trends, details and regional provider responses. Media kind plus TMDB ID identifies each title. Separate timestamps govern metadata, availability and external ratings. Search results without availability remain unconfirmed until checked. Quota accounting includes retries. Cursors allow interrupted pages to be replayed safely. See API.md for sources and service limitations.

**Views and storage.** Home rails and paged browse results render a bounded number of native controls. The provider registry supplies official launch URLs independently of the metadata services. Structured user data and catalog records live in IndexedDB. Personal lists reference title IDs so cache eviction can preserve the lists. JSON backup contains portable preferences and IDs only.

**Build and offline lifecycle.** Vite emits hashed JavaScript and CSS. A post-build script hashes all deployable bytes and generates a service worker with a scope-specific shell cache. A new worker waits for existing clients to close before activating. It precaches local assets only. API requests and third-party artwork never enter the worker cache. Cached metadata and the launcher remain accessible offline. Provider playback requires connectivity and the provider's supported Chrome environment.

**Verification.** The unit suite exercises parsing, filtering, catalog transactions, expiry, quota behavior and preference validation. The browser suite launches the production build under a subdirectory on a loopback server, injects fixtures only into an isolated browser profile and tests the rendered controls. Successful authenticated API calls and physical TV/remote playback require acceptance on the target setup.
