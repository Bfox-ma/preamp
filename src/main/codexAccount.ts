// The Codex login as an account (docs/systems/accounts-and-limits.md): who `codex login` is signed in as and its
// ChatGPT plan's limits, read from one long-lived `codex app-server` (account/read, account/rateLimits/read, and the
// account/rateLimits/updated notification). No token is ever seen here; Codex keeps its own login in ~/.codex.
import { AppServer, codexLimits, findCodex } from '../core/codex';
import { APP_NAME } from '../core/app';

/** The Codex account's id in `limitsByAccount` and the colour map. */
export const CODEX_ID = 'codex';
export type CodexWindows = Record<string, { pct: number; resetsAt?: number }>;

/** Who Codex is signed in as; undefined when Codex is missing or signed out. */
let info: { email?: string; plan?: string } | undefined;
let server: AppServer | undefined;
let ready: Promise<AppServer | undefined> | undefined;
let onLimits: (u: CodexWindows) => void = () => {};
let onInfo: () => void = () => {};

export const codexInfo = () => info;

/** The app-server, started (and handshaken) on first use and again after it exits. */
function open(): Promise<AppServer | undefined> {
  if (ready) return ready;
  if (!findCodex()) return Promise.resolve(undefined);
  const s = new AppServer();
  s.onExit = () => {
    if (server === s) server = undefined;
    ready = undefined;
  };
  s.onNotify = (method, p) => {
    if (method === 'account/rateLimits/updated') {
      const u = codexLimits(p.rateLimits);
      if (Object.keys(u).length) onLimits(u);
    } else if (method === 'account/updated') void refreshCodex();
  };
  ready = s
    .request('initialize', { clientInfo: { name: APP_NAME.toLowerCase(), title: APP_NAME, version: '1' } })
    .then(() => {
      s.notify('initialized');
      server = s;
      return s;
    })
    .catch(() => {
      s.close();
      ready = undefined;
      return undefined;
    });
  return ready;
}

/** Re-reads the login and the limits; returns the limits (undefined when signed out or unreadable). */
export async function refreshCodex(): Promise<CodexWindows | undefined> {
  const s = await open();
  if (!s) return setInfo(undefined), undefined;
  try {
    const a = (await s.request('account/read', {}))?.account;
    setInfo(a?.type === 'chatgpt' ? { email: a.email ?? undefined, plan: a.planType ?? undefined } : a ? { plan: a.type === 'apiKey' ? 'API key' : a.type } : undefined);
    if (!a) return undefined;
    const r = await s.request('account/rateLimits/read');
    const u = codexLimits(r?.rateLimits);
    return Object.keys(u).length ? u : undefined;
  } catch {
    return undefined;
  }
}
function setInfo(next: typeof info) {
  if (JSON.stringify(next) === JSON.stringify(info)) return;
  info = next;
  onInfo();
}

/** Limits Codex pushes between reads, and changes to who is signed in. */
export function watchCodex(limits: (u: CodexWindows) => void, changed: () => void) {
  onLimits = limits;
  onInfo = changed;
}

/** Codex's threads on this machine, newest first (thread/list over every folder), for Home. */
export async function listCodexConversations(): Promise<{ id: string; title: string; modified: number; cwd?: string }[]> {
  const s = await open();
  if (!s) return [];
  try {
    type T = { id: string; preview: string; name?: string | null; updatedAt?: number; createdAt?: number; cwd?: string };
    const r = await s.request<{ data: T[] }>('thread/list', { sortKey: 'updated_at', limit: 100 });
    return (r.data ?? []).map((t) => ({ id: t.id, title: (t.name || t.preview || '(no prompt)').replace(/\s+/g, ' ').slice(0, 200), modified: (t.updatedAt ?? t.createdAt ?? 0) * 1000, cwd: t.cwd }));
  } catch {
    return [];
  }
}
