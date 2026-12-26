// Launch the built app in demo mode with a renderer debugging port and a main-process inspector.
// Demo mode (QUILL_DEMO=1) uses a throwaway profile under %TEMP%\quill-demo-<pid>, never the real
// %APPDATA%\quill, so it is safe next to a running copy. We only ever kill the process tree we spawned.

import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Cdp, getJson, sleep } from './cdp';

export const REPO = resolve(import.meta.dirname, '..', '..');
const ELECTRON = join(REPO, 'node_modules', 'electron', 'dist', 'electron.exe');

export function freePort(start: number): Promise<number> {
  return new Promise((res) => {
    const s = createServer();
    s.once('error', () => res(freePort(start + 1)));
    s.listen(start, '127.0.0.1', () => s.close(() => res(start)));
  });
}

export type App = {
  proc: ChildProcess;
  pid: number;
  page: Cdp;
  main: Cdp;
  rdpPort: number;
  inspectPort: number;
  stop: () => Promise<void>;
};

export type LaunchOpts = {
  /** App folder or main script; default the repo (package.json main = out/main/index.js). */
  appPath?: string;
  env?: Record<string, string>;
  /** Keep the window on screen (default: moved off-screen so it does not cover the user's work). */
  visible?: boolean;
  log?: (s: string) => void;
  /** Seed a second (fake, token-less) account into the throwaway profile so the account chip shows. Default true. */
  seedAccounts?: boolean;
  /** Open the repo folder as one more session, focused over the one QUILL_VIEW picks. Default true. False also drops an inherited QUILL_CWD (argDir), so no real folder opens. */
  openRepo?: boolean;
  /** More command-line switches, e.g. --user-data-dir for a named profile (with env QUILL_DEMO: '' it is no demo run: docs/systems/demo-and-screenshots.md, An isolated run). */
  args?: string[];
  /** Extra code run in the main process before the app's first line (after PRE_RUN), e.g. startup timing hooks. */
  preRun?: string;
  /** Start the main process's CPU profiler before its first line (stop it with Profiler.stop on app.main). */
  profileMain?: boolean;
};

export async function launch(opts: LaunchOpts = {}): Promise<App> {
  const log = opts.log ?? (() => {});
  const rdpPort = await freePort(9333);
  const inspectPort = await freePort(rdpPort + 1);
  // App path first, then switches, then the repo folder: the app opens a session for the first folder
  // argument after its own path (argDir), so both builds get the same demo layout (8 demo sessions + quill).
  const args = [
    opts.appPath ?? '.',
    // Paused before the app's first line so PRE_RUN can guard the Start-menu shortcut and seed the demo profile.
    `--inspect-brk=127.0.0.1:${inspectPort}`,
    `--remote-debugging-port=${rdpPort}`,
    // An off-screen window would otherwise count as occluded and stop producing frames.
    '--disable-features=CalculateNativeWinOcclusion',
    '--disable-renderer-backgrounding',
    ...(opts.args ?? []),
    ...(opts.openRepo === false ? [] : [REPO]),
  ];
  const env = { ...process.env, QUILL_DEMO: '1', ...opts.env } as NodeJS.ProcessEnv;
  delete env.ELECTRON_RENDERER_URL;
  delete env.ELECTRON_RUN_AS_NODE;
  if (opts.openRepo === false) delete env.QUILL_CWD;
  const proc = spawn(ELECTRON, args, { cwd: REPO, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
  const pid = proc.pid!;
  log(`spawned electron pid ${pid} (rdp ${rdpPort}, inspect ${inspectPort})`);
  let stderr = '';
  proc.stderr!.on('data', (d) => (stderr = (stderr + d).slice(-4000)));
  proc.stdout!.on('data', (d) => { if (process.env.PERF_ECHO) process.stdout.write('[app] ' + d); });
  if (process.env.PERF_ECHO) proc.stderr!.on('data', (d) => process.stdout.write('[app!] ' + d));

  const killTree = () => {
    try {
      execFileSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' });
    } catch {
      /* already gone */
    }
  };

  try {
    // Main process: attach while it waits at the first line, run PRE_RUN, let it go.
    let mainWs: string | undefined;
    for (let i = 0; i < 100 && !mainWs; i++) {
      if (proc.exitCode !== null) throw new Error(`electron exited ${proc.exitCode}: ${stderr}`);
      try {
        mainWs = (await getJson<any[]>(`http://127.0.0.1:${inspectPort}/json/list`))[0]?.webSocketDebuggerUrl;
      } catch {
        /* not up yet */
      }
      if (!mainWs) await sleep(100);
    }
    if (!mainWs) throw new Error('main-process inspector target missing');
    const main = new Cdp(mainWs);
    await main.ready;
    await main.send('Runtime.enable');
    await main.send('Debugger.enable');
    const paused = new Promise<void>((res) => {
      const off = main.on('Debugger.paused', () => (off(), res()));
      setTimeout(res, 5000);
    });
    await main.send('Runtime.runIfWaitingForDebugger');
    await paused;
    await main.eval(PRE_RUN.replace('__ACCOUNTS__', opts.seedAccounts === false ? 'false' : 'true'), { commandLineAPI: true, sync: true });
    if (opts.profileMain) {
      await main.send('Profiler.enable');
      await main.send('Profiler.setSamplingInterval', { interval: 200 });
      await main.send('Profiler.start');
    }
    if (opts.preRun) await main.eval(opts.preRun, { commandLineAPI: true, sync: true });
    // --inspect-brk also holds every worker thread (execOff, the terminal's pty worker, the map / stats workers) at its
    // first line: let each one run as it starts, so those paths behave as in the real app.
    main.on('NodeWorker.attachedToWorker', (p: any) => {
      for (const [id, method] of [[1, 'Runtime.runIfWaitingForDebugger']] as const)
        void main.send('NodeWorker.sendMessageToWorker', { sessionId: p.sessionId, message: JSON.stringify({ id, method }) }).catch(() => {});
    });
    await main.send('NodeWorker.enable', { waitForDebuggerOnStart: false }).catch(() => {});
    await main.send('Debugger.resume').catch(() => {});
    await main.send('Debugger.disable').catch(() => {});

    // Renderer page target.
    let pageWs: string | undefined;
    for (let i = 0; i < 150 && !pageWs; i++) {
      if (proc.exitCode !== null) throw new Error(`electron exited ${proc.exitCode}: ${stderr}`);
      try {
        const list = await getJson<any[]>(`http://127.0.0.1:${rdpPort}/json/list`);
        pageWs = list.find((t) => t.type === 'page' && /renderer[\\/]index\.html/.test(t.url))?.webSocketDebuggerUrl;
      } catch {
        /* not up yet */
      }
      if (!pageWs) await sleep(200);
    }
    if (!pageWs) throw new Error('renderer page target never appeared');
    // Main-process helpers: window placement, IPC push counter, event-loop delay, CPU metrics.
    await main.eval(MAIN_PROBE.replace('__VISIBLE__', opts.visible ? 'true' : 'false'), { commandLineAPI: true });

    const page = new Cdp(pageWs);
    await page.ready;
    await page.send('Runtime.enable');
    await page.send('Page.enable');
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    // Wait for the app to render its session rail.
    for (let i = 0; i < 100; i++) {
      const ok = await page.eval<boolean>(`!!document.querySelector('[data-lane]')`).catch(() => false);
      if (ok) break;
      await sleep(200);
    }

    const stop = async () => {
      page.close();
      try {
        await main.eval(`(() => { const { app } = __perfElectron; setTimeout(() => app.quit(), 10); return true; })()`, { timeoutMs: 2000 });
      } catch {
        /* inspector may close as the app quits */
      }
      main.close();
      for (let i = 0; i < 30 && proc.exitCode === null; i++) await sleep(200);
      if (proc.exitCode === null) killTree();
      // The demo profile is removed on will-quit; clean up after a forced kill.
      const prof = join(tmpdir(), `quill-demo-${pid}`);
      if (existsSync(prof)) {
        await sleep(500);
        try {
          rmSync(prof, { recursive: true, force: true });
        } catch {
          /* best effort */
        }
      }
      log(`stopped electron pid ${pid}`);
    };
    return { proc, pid, page, main, rdpPort, inspectPort, stop };
  } catch (e) {
    killTree();
    await sleep(500);
    try {
      rmSync(join(tmpdir(), `quill-demo-${pid}`), { recursive: true, force: true });
    } catch {
      /* best effort */
    }
    throw e;
  }
}

/**
 * Runs in the main process before the app's first line. (1) The app rewrites its Start-menu shortcut on
 * every non-snapshot start (ensureShortcut); a harness run must never touch it, so writeShortcutLink is a
 * no-op here (ensureShortcut then returns early). (2) Seed accounts.json in the throwaway demo profile
 * (DEMO_PROFILE = %TEMP%\quill-demo-<pid>) with one fake account: no token, never used to call Claude.
 */
const PRE_RUN = String.raw`(() => {
  const { shell } = require('electron');
  shell.writeShortcutLink = () => false;
  // Demo mode does not stop every path from starting Claude (a session opened from /resume is a real
  // session), so the harness blocks Claude processes outright: the spawn is swapped for a node process
  // that exits 1 at once, and counted. Builtin ESM bindings are refreshed so the app's imports see it.
  const cp = require('child_process');
  const origSpawn = cp.spawn;
  globalThis.__perfBlocked = [];
  const isClaude = (c, a) => /claude/i.test(String(c).split(/[\\/]/).pop() || '') || (Array.isArray(a) && a.some((x) => /claude-agent-sdk|claude-code|[\\/]claude(\.exe)?$/i.test(String(x))));
  cp.spawn = function (c, a, o) {
    if (isClaude(c, a)) {
      globalThis.__perfBlocked.push(String(c).split(/[\\/]/).pop());
      return origSpawn.call(this, process.execPath, ['-e', 'process.exit(1)'], { env: { ELECTRON_RUN_AS_NODE: '1' }, stdio: 'pipe', windowsHide: true });
    }
    return origSpawn.apply(this, arguments);
  };
  require('module').syncBuiltinESMExports();
  if (__ACCOUNTS__) {
    const fs = require('fs'), path = require('path'), os = require('os');
    const dir = path.join(os.tmpdir(), 'quill-demo-' + process.pid);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'accounts.json'), JSON.stringify({ accounts: [{ id: 'perf-second', label: 'second-account', token: '' }], defaultId: 'default' }));
  }
  return true;
})()`;

/** Evaluated once in the main process (Node inspector, command-line API gives us require). */
const MAIN_PROBE = String.raw`(() => {
  const electron = require('electron');
  globalThis.__perfElectron = electron;
  const { BrowserWindow, app } = electron;
  const win = BrowserWindow.getAllWindows()[0];
  if (!__VISIBLE__ && win) {
    win.setPosition(-4000, -4000);
    win.setSkipTaskbar(true);
    win.blur();
  }
  if (win) win.webContents.setBackgroundThrottling(false);
  // Count every wire push to the window, per channel. Bytes only while sizing is on (costs a stringify).
  const sends = {};
  let sizing = false;
  if (win) {
    const wc = win.webContents;
    const orig = wc.send.bind(wc);
    wc.send = (ch, ...a) => {
      const c = sends[ch] || (sends[ch] = { n: 0, bytes: 0 });
      c.n++;
      if (sizing) { try { c.bytes += JSON.stringify(a).length; } catch {} }
      return orig(ch, ...a);
    };
  }
  const { monitorEventLoopDelay } = require('perf_hooks');
  const eld = monitorEventLoopDelay({ resolution: 5 });
  eld.enable();
  globalThis.__perfMain = {
    sends: () => JSON.parse(JSON.stringify(sends)),
    resetSends: () => { for (const k of Object.keys(sends)) delete sends[k]; },
    sizing: (on) => { sizing = on; },
    eldReset: () => eld.reset(),
    eld: () => ({ maxMs: eld.max / 1e6, p99Ms: eld.percentile(99) / 1e6, meanMs: eld.mean / 1e6 }),
    metrics: () => app.getAppMetrics().map((m) => ({ pid: m.pid, type: m.type, cpu: m.cpu.percentCPUUsage, cum: m.cpu.cumulativeCPUUsage, idleWakeups: m.cpu.idleWakeupsPerSecond, mem: m.memory.workingSetSize })),
    cpu: () => process.cpuUsage(),
    blocked: () => globalThis.__perfBlocked || [],
  };
  return true;
})()`;
