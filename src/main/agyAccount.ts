// The Antigravity login as an account (docs/systems/accounts-and-limits.md, docs/antigravity-plan.md): whether
// `agy login` is signed in and its plan's limits, read with `agy usage` (a few seconds per read, so at most every
// five minutes). No token is ever seen here; agy keeps its own login.
import { AGY_MISSING, agyUsage, findAgy, type AgyWindows } from '../core/agy';
import { AppServer } from '../core/codex';

/** The Antigravity account's id in `limitsByAccount`, the colour map and the prompt's account picker. */
export const AGY_ID = 'antigravity';

let signedIn = false;
let lastRead = 0;
let reading: Promise<AgyWindows | undefined> | undefined;
const EVERY = 5 * 60_000;

/** Signed in (the last read answered); undefined when agy is missing or signed out. */
export const agyInfo = (): { plan?: string } | undefined => (signedIn ? {} : undefined);
export const agyInstalled = () => !!findAgy();

/** Re-reads the limits when the last read is older than five minutes (now with `force`); undefined when signed out. */
export async function refreshAgy(force = false): Promise<AgyWindows | undefined> {
  if (!force && (reading || Date.now() - lastRead < EVERY)) return undefined;
  lastRead = Date.now();
  reading ??= agyUsage();
  try {
    const u = await reading;
    signedIn = !!u;
    return u;
  } finally {
    reading = undefined;
  }
}

/** Every Antigravity conversation on this machine, newest first (session/list in a short-lived `agy acp`), for Home. */
export async function listAgyConversations(): Promise<{ id: string; title: string; modified: number; cwd?: string }[]> {
  if (!findAgy()) return [];
  const s = new AppServer({ exe: findAgy(), args: ['acp'], name: 'Antigravity', missing: AGY_MISSING });
  try {
    await s.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    const out: { id: string; title: string; modified: number; cwd?: string }[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 5; i++) {
      const r = await s.request<{ sessions?: { sessionId: string; cwd?: string; title?: string | null; updatedAt?: string | null }[]; nextCursor?: string | null }>('session/list', cursor ? { cursor } : {});
      for (const x of r.sessions ?? []) out.push({ id: x.sessionId, title: (x.title || '(no title)').replace(/\s+/g, ' ').slice(0, 200), modified: x.updatedAt ? Date.parse(x.updatedAt) || 0 : 0, cwd: x.cwd });
      cursor = r.nextCursor ?? undefined;
      if (!cursor) break;
    }
    return out;
  } catch {
    return [];
  } finally {
    s.close();
  }
}
