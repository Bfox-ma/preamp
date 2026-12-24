# src/preload: the window.quill bridge

- `src/preload/index.ts` exposes one object, `api`, through `contextBridge` as `window.quill`;
  its type is `QuillApi` from the IPC contract `src/shared/ipc.ts` (the renderer sees it through
  `src/renderer/src/env.d.ts`).
- No logic here: each channel is one line (`invoke('x')` / `send('x')`), each event one `listen()`.
  Signatures and their docs live in the contract; main registers the same channels with
  `handle()` / `on()` from `src/main/ipc.ts`, so a mismatch fails to compile.
- Type imports from main/core only (`import type`); never import runtime code from them.
