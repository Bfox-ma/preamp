# 0037. No page inside the app

Status: Accepted (2026-12-23)

## Context

[0035](0035-embedded-live-preview.md) put a session's dev server in a fourth tab, a webview with rules of its own in main,
and gave agents `preview_screenshot` and `preview_console`. That is a second browser to keep safe and to maintain, beside
the real one that is already open.

## Decision

The Preview tab, its webview, its main side and both agent tools are removed. A dev server opens in the system browser from
Details, the Servers screen and Server cards. A session's tabs are Chat, Changes and Terminal (Alt+1 to Alt+3).

Snip (Ctrl+Shift+X) stays: it takes a picture of the screen, so also of the browser, into the prompt. The file preview
beside the chat and `/resume`'s conversation preview are other things and stay.

## Consequences

- `webviewTag` is off again: nothing in the window can hold a page.
- An agent cannot look at a page by itself. It reads the server's log (`dev_server`), or you snip the page for it.
- A saved conversation that used the two tools shows those calls as ordinary tool rows, without the picture.
