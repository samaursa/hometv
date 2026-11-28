# HomeTV Companion

Load the packaged `build/homeTV-extension` directory from `chrome://extensions` using Developer mode → Load unpacked. Click the HomeTV Companion toolbar action to open or focus its packaged HomeTV page, which needs no local server. Source extension files alone do not contain the app; use the project's packaging command to assemble it. Reload HomeTV after enabling or reloading the extension. Use a regular Chrome window; F11 preserves its fullscreen state as the companion opens an adjacent provider tab. Chrome app/popup windows display an actionable launch error.

The original HomeTV tab stays open with its DOM intact. Close the owned provider tab, or use **Ctrl+Shift+Y**, to activate HomeTV again. Configure a remote to send that shortcut for the most reliable return. In owned provider pages, **BrowserBack**, **GoBack**, and **Backspace** keydown events also return when focus is outside editable fields. Chrome or the operating system may intercept hardware Back before a page receives it; the command shortcut is the fallback. Ordinary streaming tabs are not owned and their navigation is left alone. The extension never installs a system-wide key hook.

Ownership is stored in `chrome.storage.session`, surviving service-worker suspension but ending with the browser session. Remote return works on provider pages listed in the manifest; the command also works after an owned tab navigates elsewhere. Closing the original HomeTV tab removes ownership from its provider tab.

## Page bridge

Only top-frame pages at exactly `http://127.0.0.1:4173`, `http://localhost:4173`, or this extension's own `/app/index.html` are accepted. Other extension pages, local ports, HTTPS, and hosts are rejected. There is no externally connectable or external-message API. The packaged `app/index.html` loads the bridge using `<script src="../home-bridge.js"></script>`; local preview receives it automatically as a content script.

Register listeners before dispatching events, on `document`:

- Dispatch `CustomEvent('hometv:probe')`; extension replies `hometv:ready` with `detail: { version: 1 }`.
- Dispatch `CustomEvent('hometv:launch', { detail: { url, provider, requestId } })`. `requestId` must be a string of at most 200 characters. Provider is `8`/`'netflix'`, `119`/`'prime'`/`'primevideo'`, or `337`/`'disney'`/`'disneyplus'`; numeric strings also work.
- Receive `hometv:result` with `detail: { requestId, ok: true }` after Chrome opens the owned provider tab, or `{ requestId, ok: false, error }` after rejection/failure. A malformed request ID is ignored. HomeTV can restore its own originating poster immediately after success while its tab is hidden.

Launch URLs must use HTTPS with no credentials and match the selected provider's official title shape. Accepted hosts are the apex and `www` forms of `netflix.com`, `primevideo.com`, `disneyplus.com`, `amazon.com`, and `amazon.ca`. Netflix accepts numeric `/title/` links (including Canadian locale prefixes); Prime Video accepts `/detail/` title IDs with optional supported locale/slug; Amazon accepts `/gp/video/detail/` or `/dp/` title IDs; Disney+ accepts movie/series title links, `/browse/entity-` UUID links, or `/video/` UUID links. Validation matches the app's title-link rules and preserves query/hash text. Redirects belong to the provider; this allowlist validates the initial destination.
