// Named secrets (ADR 0036, docs/systems/secrets.md): saved encrypted with Windows DPAPI (safeStorage, as accounts.ts)
// in %APPDATA%\quill\secrets.json, handed to a session's own commands after the user allows it (request_env). A value
// is decrypted only when a command starts; it never goes to the window, the transcript, a log or an agent.
import { app, safeStorage } from 'electron';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { askedNames, badName, badValue, hider, SECRET_ASK } from '../core/secrets';
import type { ProjectAsk, ToolReply } from '../core/walkthrough';
import { DEMO, type Lane, lanes, laneName, SNAPSHOT } from './index';
import { handle } from './ipc';

type Stored = { name: string; value: string /* base64 of the DPAPI-encrypted value */ };
const file = () => join(app.getPath('userData'), 'secrets.json');
let list: Stored[] | undefined;
/** Read once. A file that is there but unreadable is left alone: saving over it would lose what it holds. */
let broken = false;
function saved(): Stored[] {
  if (list) return list;
  if (DEMO || SNAPSHOT) return (list = ['DATABASE_URL', 'STRIPE_SECRET_KEY'].map((name) => ({ name, value: '' })));
  try {
    const x = JSON.parse(readFileSync(file(), 'utf8')) as { secrets?: Stored[] };
    list = (x.secrets ?? []).filter((s) => typeof s?.name === 'string' && typeof s.value === 'string');
  } catch (e) {
    broken = (e as NodeJS.ErrnoException).code !== 'ENOENT';
    list = [];
  }
  return list;
}
function write(next: Stored[]) {
  if (broken) throw new Error(`${file()} could not be read, so nothing was saved over it.`);
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify({ secrets: next }, null, 2));
  renameSync(tmp, file());
  list = next;
}

/** What each open session may use, until it closes (never written down). */
const granted = new Map<string, Set<string>>();
export const dropGrants = (laneId: string) => void granted.delete(laneId);

/** The variables this session was allowed, for a command about to start, and what keeps them out of its output. */
export function secretsFor(laneId: string): { env: Record<string, string>; hide: (text: string) => string } | undefined {
  const names = granted.get(laneId);
  if (!names?.size) return undefined;
  const env: Record<string, string> = {};
  for (const s of saved()) {
    if (!names.has(s.name)) continue;
    try {
      env[s.name] = safeStorage.decryptString(Buffer.from(s.value, 'base64'));
    } catch {
      /* saved by another Windows user or damaged: the command runs without it */
    }
  }
  return Object.keys(env).length ? { env, hide: hider(env) } : undefined;
}

/** request_env: always the user's own answer, whatever the session's mode or earlier answers. */
export async function requestEnv(l: Lane, a: Extract<ProjectAsk, { kind: 'env' }>): Promise<ToolReply> {
  if (DEMO || SNAPSHOT) return { ok: false, text: 'Demo run: no secrets.' };
  const asked = askedNames(a.names, saved().map((s) => s.name));
  if ('error' in asked) return { ok: false, text: asked.error };
  const reason = a.reason.trim().slice(0, 500);
  if (!reason) return { ok: false, text: 'reason is required: the user sees it when they decide.' };
  const names = asked.names;
  const d = await l.session.hostAsk(SECRET_ASK, names.join(', '), { variables: names.join(', '), reason }, `${laneName(l)} asks to use saved secrets.`);
  if (d.behavior !== 'allow') return { ok: false, text: d.behavior === 'deny' && d.typed && d.message?.trim() ? `The user said no: ${d.message.trim()}` : 'The user said no. Do not ask again; carry on without it or ask them how.' };
  if (!lanes.includes(l)) return { ok: false, text: 'Your session was closed.' };
  // Removed in Settings while the box waited, or not readable by this Windows user.
  const set = granted.get(l.id) ?? new Set<string>();
  granted.set(l.id, new Set([...set, ...names]));
  const got = secretsFor(l.id)?.env ?? {};
  const lost = names.filter((n) => !(n in got));
  if (lost.length) {
    granted.set(l.id, set);
    return { ok: false, text: `Could not be read: ${lost.join(', ')}. Ask the user to save it again in Settings > Accounts > Secrets.` };
  }
  return { ok: true, text: `Granted: ${names.join(', ')} (injected into environment; value not shown). Commands started from now on with dev_server have it, and so do the user's own ! commands; start a running server again to give it to it. Your own shell tool does not have it.` };
}

handle('secretNames', () => saved().map((s) => s.name));
handle('secretSave', (name: string, value: string): { ok: boolean; error?: string } => {
  const n = String(name).trim();
  const v = String(value);
  const error = badName(n) ?? badValue(v);
  if (error) return { ok: false, error };
  if (DEMO || SNAPSHOT) return { ok: false, error: 'Demo run: nothing is saved.' };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Windows encryption (DPAPI) is not available, so the value cannot be stored safely.' };
  try {
    const next = { name: n, value: safeStorage.encryptString(v).toString('base64') };
    write([...saved().filter((s) => s.name.toUpperCase() !== n.toUpperCase()), next].sort((a, b) => a.name.localeCompare(b.name)));
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
});
/** Removed: no command started from now on gets it, in any session. */
handle('secretRemove', (name: string): { ok: boolean; error?: string } => {
  if (DEMO || SNAPSHOT) return { ok: false, error: 'Demo run: nothing is removed.' };
  try {
    // Windows' environment ignores case, and so does saving: api_key and API_KEY are one secret.
    const same = (n: string) => n.toUpperCase() === String(name).trim().toUpperCase();
    write(saved().filter((s) => !same(s.name)));
    for (const g of granted.values()) for (const n of [...g]) if (same(n)) g.delete(n);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
});
