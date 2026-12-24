# 0035. A live preview inside the app

Status: Superseded by 0037 (2026-12-23)

## Context

A session building a web page is checked by switching to a browser, taking a screenshot and pasting it back. The agent
cannot see the page or its console at all.

## Decision

A session with a running dev server has a Preview tab (Alt+4) beside Chat, Changes and Terminal: the page in an
Electron `<webview>`, with its address, Back, Reload, Desktop / Mobile, a console lamp and Snip to prompt. Every engine
gets two read-only tools, `preview_screenshot` and `preview_console`, which never ask.

The page is untrusted code inside the app, so main decides what it may be, never the renderer (preview.ts there,
its rules in core; both since removed):

- Only `http://localhost:*` and `http://127.0.0.1:*` load as a page, however the load starts. A link elsewhere opens in
  the system browser, at most one a second; other schemes go nowhere. Popups never open a window.
- `will-attach-webview` refuses any other source or partition, removes the preload and forces `nodeIntegration: false`,
  `contextIsolation: true`, `sandbox: true` and `webSecurity: true`.
- It has its own storage (`persist:preview`), apart from the app's. Permissions and downloads are refused.
- The log is the last 100 warnings, errors and failed requests of the page now shown, in memory only.

The agents' tools read the page the user has open; for another page, server or size (or with no tab open) main loads it
in a hidden window under the same rules, then closes it. They reach only the session's own servers, and a path cannot
leave the server's origin.

## Consequences

- `webviewTag` is on for the app's window. Every webview goes through the rules above; nothing else in the app uses one.
- What the page writes to its console reaches an agent's context, so the tool says it was written by the page.
- The page may still load scripts, fonts and data from anywhere, as in a browser. Only where it can go is confined.
- A dev server on `https://` or another host does not show; the port chip still opens it in the browser.
- No preview settings, no saved history, no device list beyond the two sizes.
