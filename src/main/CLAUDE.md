# src/main: Electron main process (Node)

- Owns every session (`src/main/index.ts`; code names: glossary), all IPC handlers (index.ts and the
  `ipc-*.ts` modules beside it), the wire to the window, persistence in `%APPDATA%\quill`, git/ports
  polling, notifications, accounts, demo and snapshot mode. Map: `docs/systems/sessions-and-panes.md`.
- Actions take the session id and use `byId`, which ignores an unknown id. `laneOr()` (focused
  fallback) is legacy, for read-only listing only (ADR 0006); new handlers take the id first and
  use `byId`. Account channels take their own ids.
- File access goes through `insideRoot()` in `src/main/files.ts` (real-path confinement to the
  session root). Never read or write a renderer-supplied path without it.
- A new IPC channel: add it to the contract (`src/shared/ipc.ts`: `Invoke`, `Send` or `Push`), register it here
  with `handle()` / `on()` (or send it with `push()`) from `src/main/ipc.ts`, and add its one-line forwarder in
  `src/preload/index.ts`. A mismatch anywhere fails `npx tsc`. Never use `ipcMain` or `webContents.send` directly.
- Demo/snapshot runs (`DEMO`, `SNAPSHOT`) must never write real files (`save()`, `writePids()`).
- Never log or send account tokens over IPC.
- Changed `src/main/files.ts`? Also run `npx tsx scripts/check-files.ts`.
