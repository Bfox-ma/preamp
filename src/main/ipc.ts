// Typed IPC for main: handle() and on() register a channel from the contract (src/shared/ipc.ts), push() sends an
// event to a window. The handler gets the channel's arguments without the Electron event; a handler whose
// arguments or result don't match the contract fails to compile.
import { ipcMain, type BrowserWindow } from 'electron';
import type { Internal, Invoke, Push, Send } from '../shared/ipc';

type Result<K extends keyof Invoke> = Awaited<ReturnType<Invoke[K]>>;

/** Answer a renderer invoke. A void channel's handler may return anything (it is dropped on the way). */
export function handle<K extends keyof Invoke>(
  ch: K,
  f: (...a: Parameters<Invoke[K]>) => (Result<K> extends void ? unknown : Result<K> | Promise<Result<K>>),
): void {
  ipcMain.handle(ch, (_e, ...a) => f(...(a as Parameters<Invoke[K]>)));
}

/** Listen for a renderer send (no answer). */
export function on<K extends keyof Send | keyof Internal>(
  ch: K,
  f: (...a: Parameters<(Send & Internal)[K]>) => unknown,
): void {
  ipcMain.on(ch, (_e, ...a) => void f(...(a as Parameters<(Send & Internal)[K]>)));
}

/** Send an event to a window, if it is still there. */
export function push<K extends keyof Push>(w: BrowserWindow | null | undefined, ch: K, ...a: Push[K]): void {
  if (w && !w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.send(ch, ...a);
}
