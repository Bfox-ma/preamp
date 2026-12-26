# Dev servers (the dev_server tool)

Claude asks the app for a dev server instead of starting one in its shell. The app picks the port by the user's
ports rules, sets the browser tab title, runs the server, waits until it listens and answers with the URL. The app
owns the process: the session's servers show it with Stop, and closing the session (or the app) stops it.

## The tool

`dev_server` sits on the app's in-process MCP server beside `show_code` and `draft`
(`walkServer()` in `src/core/walkthrough.ts`, present when the session was given `onServer`; every session from
`addLane()` is). Input: `action` (start by default, `list`, `logs`, `stop`), `command` (with `{port}` where the port
goes), `name` (`dev` by default; starting a name that runs restarts it), `folder` (relative to the session folder),
`kind` (`frontend` 5170-5199 or `backend` 8000-8099, guessed from the command). The transcript draws it as
`Server(web: npx vite ...)` / `Server(list)` (`cliTool()`).

Permission: a start runs a command, so it asks like Bash (in auto mode the classifier decides, as for Bash); list,
logs and stop act only on the session's own servers and never ask (`askPermission()` in `src/core/session.ts`).

## How a start runs (`serverTool()` in `src/main/devservers.ts`)

1. Port (`pickPort()`): the one this folder and name used last time (`%APPDATA%\quill\ports.json`, written once a
   server listens) when nothing listens there and no other app server holds it; else the first free port in the
   range. Free means: not in netstat's listeners (`listeners()` in main), not another app server's, and nothing
   answers a connect on 127.0.0.1 or ::1. Another session's or another program's port is never taken.
2. Command (`withPort()`): `{port}` replaced; else an existing `--port N` rewritten; else `--port N --strictPort`
   added for `vite` and `npm run dev` / `pnpm dev` / `yarn dev`, `--port N` for `uvicorn`; anything else gets only
   the `PORT` variable.
3. Started through cmd.exe in the folder with `PORT`, `VITE_TAB_TITLE` (the session's name), `BROWSER=none` and no
   colour. Output goes to `%APPDATA%\quill\servers\<session>-<name>.log` and a 400-line buffer.
4. Ready when the port answers (polled for 60 s): the reply has the URL, the tab title and the log path. Exiting
   first fails with the last output. Still not listening after 60 s: it keeps running and the reply says so.

## Where it shows

- `LaneSummary.ports` lists the app's servers that are up or `starting` first (`portsOf()`, with `server` = its id), then the ones found
  under the session's Claude process (`scanPorts()`); `LaneSummary.crashed` lists app servers that exited. A server
  that exits stays listed (status exited, `endedAt`) until it is restarted or dismissed.
- Details, the Now block's Servers: three rows, then "Show N more"; `:port` opens the browser, and an app server's name opens the row in place (`srvOpen`): its last
  output (`ServerLog`, re-read every 1.5 s, trouble lines in the error text colour) and `ServerKeys` (Open, Restart,
  Stop, Full log; Restart, Dismiss, Full log once it exited). A crashed one (an exit code other than 0) is a row of
  Needs you only, whatever listens on its port since, until it is restarted or dismissed; one that just ended is a row of Work. A server the app did not start has no log: `:port` and, on hover, Copy.
- The Servers screen (`ServersView`, App's center view 'servers'): the rail foot's SERVERS key (`ServersKey`: lamp green
  while servers run, red when one crashed, the running count) or Go > Servers toggles it (`useServersSwitch()`).
  Drawn in the display style (design S1, 2026-12-16): a readout on top (running, crashed with the first crash named,
  outside, every port in use as an annunciator, a crashed one coral), then a rack per session (its lamp and label down
  a gutter, name, folder, branch, Open session) with a row per server (`ServerLine`: lamp, name, the port on the VFD,
  command, uptime; Open, Logs, Stop, or Restart, Logs, Dismiss once it exited; Logs opens its output under it with
  Full log; the first crashed one opens on its log), then a rack of listeners on the dev ports the app did not start
  (`serversOverview` channel: netstat, with the session when the process runs under one, else its process name; Open
  only, never Stop). Re-read every 3 s while shown. Demo runs show `demoServers()`
  (`npx tsx scripts/perf/probe-servers.ts <outDir>` shoots it).
- Restart (`restartServer()`) runs the start again with the command, name, folder and kind it was started with;
  Full log opens the log file in the user's editor (`openServerLog`).
- `lane-pids.json` lists each server's process with `server: true`, and the user's `~/.claude/scripts/ports.ps1`
  matches any process in a listener's tree against it, so `ports.ps1` names the session's folder as the owner.
- Closing a session stops its servers (`stopLaneServers()` in `closeLane()`); quitting the app stops all
  (`stopAllServers()` on `will-quit`). Stop ends the whole tree (`taskkill /T /F`).

## Opening a server

A server opens in your browser: its `:port` in Details, Open in `ServerKeys` and on a Server
card in the chat. The app does not show the page itself: the Preview tab and the agents' two page tools (ADR 0035) were
removed on 2026-12-23 ([ADR 0037](../decisions/0037-no-embedded-preview.md)). To put a page in the prompt, use Snip
(Ctrl+Shift+X, [composer-and-keys](composer-and-keys.md)).

## Key symbols
- `src/main/devservers.ts`: `ServerAsk`, `DevServer`, `ServerHost`, `initServers()`, `serverTool()`, `pickPort()`, `withPort()`, `stopServer()`, `stopLaneServers()`, `stopAllServers()`, `laneServers()`, `laneCrashed()`, `allServers()`, `serverLog()`, `restartServer()`, `serverPids()`
- `src/renderer/src/Servers.tsx`: `ServersView`, `ServersKey`, `ServerLog`, `ServerKeys`, `useServersSwitch()`, `OPEN_SERVERS`
- `src/main/index.ts`: `portsOf()` (the server host passed at app start lives here too; the stopServer channel is in `src/main/ipc-worktrees.ts`)
- `src/core/walkthrough.ts`: `SERVER_DESCRIPTION`, `walkServer()`
- `src/core/tools.ts`: `DEV_SERVER`, `DEV_SERVER_TOOL`

## Traps
- A server that ignores both the flag and `PORT` listens on its own port: the start then reports not listening
  after 60 s. The tool description tells Claude to put `{port}` in the command.
- `npm run dev` with a script that already sets `--port` gets a second one; pass `{port}` with the real command.
- Logs live in the app's data folder, outside the project; Claude reads them with `action: logs` (or the path it
  is given). In the app: Details' open row and the Servers screen show the last 200 lines; Full log opens the file.

## Verify
- `npx tsx scripts/check-server-tool.ts` (real SDK, under a cent): a Haiku session in default mode starts a server
  (the start asks; list does not), the call reaches `onServer` with the command and folder, rows read `Server(...)`.
- The process side: a tsx script with an `electron` stub (tsconfig `paths`) that starts `python -m http.server
  {port}` through `serverTool()`: backend range, HTTP 200, list / logs, a second session gets another port, stop
  frees the port, the sticky port comes back, a failing command reports its output.
