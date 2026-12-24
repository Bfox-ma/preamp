// Saved Claude subscriptions. Each is a long-lived OAuth token from `claude setup-token`, kept
// encrypted with Windows DPAPI (Electron safeStorage) and handed to a lane's Claude process as
// CLAUDE_CODE_OAUTH_TOKEN. Settings, hooks, CLAUDE.md and session history stay shared.
// 'default' is the normal Claude Code login and needs no token.
import { app, safeStorage } from 'electron';
import { ACCOUNT_COLORS, ACCOUNT_COLORS_AUTO, ANTIGRAVITY_GRADIENT, isAccountColor } from '../core/app';
import { spawn } from 'node:child_process';
import { execOff } from './exec';
import { readFileSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { APP_NAME } from '../core/app';
import { AGY_ID, agyInfo, agyInstalled } from './agyAccount';
import { findCodex } from '../core/codex';
import { CODEX_ID, codexInfo } from './codexAccount';

export type AccountInfo = {
  id: string;
  label: string;
  email?: string;
  org?: string;
  plan?: string;
  /** Its colour (hex), picked or given in turn. */
  color?: string;
  /** Codex (`codex login`, codexAccount.ts), Antigravity (`agy login`, agyAccount.ts) or Claude (absent). */
  kind?: 'codex' | 'antigravity';
};
type Stored = AccountInfo & { token: string /* base64 of the DPAPI-encrypted token */ };
type File = {
  accounts: Stored[];
  defaultId: string;
  /** When a session's account runs out: the order to move to (account ids), and the ones never to use for it. */
  switchOrder?: string[];
  switchOff?: string[]; /** Picked account colours by account id. */ colors?: Record<string, string>; /** Your names for the Claude Code login, by its email (a different login keeps its own). */ loginNames?: Record<string, string>; /** Your names for the Codex and Antigravity logins, by account id. */ agentNames?: Record<string, string> };

const file = () => join(app.getPath('userData'), 'accounts.json');
let data: File = { accounts: [], defaultId: 'default' };
let defaultInfo: AccountInfo = { id: 'default', label: 'Claude Code login' };

/** The name an account goes by everywhere: the part of its email before the @. */
const nameOf = (email?: string) => (email ? email.split('@')[0] : '');
let defaultReady: Promise<void> = Promise.resolve();

/** `onReady` runs once the default login's details are known, so its name can be pushed out. Demo and snapshot runs
 *  (`demo`) never ask `claude auth status`: the default login is a stand-in, so a screenshot never shows the user's email. */
export function loadAccounts(onReady?: () => void, demo = false) {
  if (demo) {
    defaultInfo = { id: 'default', label: 'alex', email: 'alex@acme.dev' };
    defaultReady = Promise.resolve();
    onReady?.();
    return;
  }
  try {
    data = { accounts: [], defaultId: 'default', ...JSON.parse(readFileSync(file(), 'utf8')) };
  } catch {
    /* none saved yet */
  }
  // Name the default login by its account, like the others ('alex', not 'Claude Code login').
  defaultReady = status(undefined).then((s) => {
    if (s) defaultInfo = { id: 'default', label: nameOf(s.email) || 'Claude Code login', ...s };
    onReady?.();
  });
}
function persist() {
  writeFileSync(file(), JSON.stringify(data, null, 2));
}

/** The Claude accounts (what a session runs on), plus the Codex login when Codex is signed in (`codex`: shown with the
 *  limits only, never offered for a session yet). Colours are handed out across both. */
export function listAccounts(): { accounts: AccountInfo[]; defaultId: string; codex?: AccountInfo; agy?: AccountInfo } {
  const own = defaultInfo.email ? data.loginNames?.[defaultInfo.email] : undefined;
  const cx = codexInfo();
  const codex: AccountInfo | undefined = cx ? { id: CODEX_ID, label: agentName(CODEX_ID), kind: 'codex', ...cx } : undefined;
  const ag = agyInfo();
  const agy: AccountInfo | undefined = ag ? { id: AGY_ID, label: agentName(AGY_ID), kind: 'antigravity', ...ag } : undefined;
  // One-year tokens first (they are how Preamp signs in, 2026-12-17); the Claude Code login, shared with the terminal, last.
  const all: AccountInfo[] = [...data.accounts.map(({ token: _t, ...a }) => a), own ? { ...defaultInfo, label: own } : defaultInfo, ...(codex ? [codex] : []), ...(agy ? [agy] : [])];
  const picked = data.colors ?? {};
  const taken = new Set(all.map((a) => picked[a.id]).filter(Boolean));
  const free = ACCOUNT_COLORS.slice(0, ACCOUNT_COLORS_AUTO).map(([, hex]) => hex).filter((h) => !taken.has(h));
  let next = 0;
  const coloured = all.map((a) => ({
    ...a,
    color: picked[a.id] ?? (a.kind === 'antigravity' ? ANTIGRAVITY_GRADIENT : free[next++ % Math.max(1, free.length)] ?? ACCOUNT_COLORS[0][1]),
  }));
  return {
    accounts: coloured.filter((a) => !a.kind),
    codex: coloured.find((a) => a.kind === 'codex'),
    agy: coloured.find((a) => a.kind === 'antigravity'),
    defaultId: data.accounts.some((a) => a.id === data.defaultId) ? data.defaultId : 'default',
  };
}
export const defaultAccountId = () => listAccounts().defaultId;
/** The order sessions move to when their account hits a usage limit (every account; new ones go last), and the ones
 *  left out of it. */
export function switchPlan(): { order: string[]; off: string[] } {
  const ids = listAccounts().accounts.map((a) => a.id);
  const saved = (data.switchOrder ?? []).filter((id) => ids.includes(id));
  return { order: [...saved, ...ids.filter((id) => !saved.includes(id))], off: (data.switchOff ?? []).filter((id) => ids.includes(id)) };
}
export function setSwitchPlan(order: string[], off: string[]) {
  data.switchOrder = order.filter((x) => typeof x === 'string').slice(0, 30);
  data.switchOff = off.filter((x) => typeof x === 'string').slice(0, 30);
  persist();
}
/** The Codex or Antigravity login's name: yours if you renamed it, else the agent's. */
const agentName = (id: string) => data.agentNames?.[id] || (id === CODEX_ID ? 'Codex' : 'Antigravity');
export const accountLabel = (id: string) => (id === CODEX_ID || id === AGY_ID ? agentName(id) : listAccounts().accounts.find((a) => a.id === id)?.label ?? 'Claude Code login');
export const accountExists = (id: string) => id === 'default' || data.accounts.some((a) => a.id === id);
/** An account a session can run on: a Claude account, or the Codex / Antigravity login when that CLI is installed. */
export const accountUsable = (id: string) => accountExists(id) || (id === CODEX_ID && !!findCodex()) || (id === AGY_ID && agyInstalled());

/** Environment for a lane on this account: nothing for the default login, else its token. */
export function accountEnv(id: string): Record<string, string> {
  const a = data.accounts.find((x) => x.id === id);
  if (!a) return {};
  try {
    return { CLAUDE_CODE_OAUTH_TOKEN: safeStorage.decryptString(Buffer.from(a.token, 'base64')) };
  } catch {
    return {};
  }
}

/** `claude auth status --json` for a token (or the default login): who it is and what plan. */
function status(token: string | undefined): Promise<Omit<AccountInfo, 'id' | 'label'> | undefined> {
  const env = { ...process.env };
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
  // Off the main thread (exec.ts): one run per account at startup.
  return execOff('claude', ['auth', 'status', '--json'], { env, timeout: 30_000 }).then(
    (out) => {
      try {
        const j = JSON.parse(out);
        return j.loggedIn ? { email: j.email, org: j.orgName, plan: j.subscriptionType } : undefined;
      } catch {
        return undefined;
      }
    },
    () => undefined,
  );
}

/** Check a pasted token against Claude, then save it encrypted. */
export async function addAccount(token: string, label?: string): Promise<{ ok: true; account: AccountInfo } | { ok: false; error: string }> {
  token = token.trim();
  if (!token) return { ok: false, error: 'Paste the token that claude setup-token printed.' };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: 'Windows encryption (DPAPI) is not available, so the token cannot be stored safely.' };
  const s = await status(token);
  if (!s) return { ok: false, error: 'Claude did not accept that token. Run claude setup-token again and paste the whole token.' };
  await defaultReady;
  const existing = data.accounts.find((a) => a.email && a.email === s.email && a.org === s.org);
  const account: Stored = {
    id: existing?.id ?? `a${Date.now().toString(36)}`,
    label: label?.trim() || nameOf(s.email) || 'Claude account',
    ...s,
    token: safeStorage.encryptString(token).toString('base64'),
  };
  data.accounts = [...data.accounts.filter((a) => a.id !== account.id), account];
  if (!data.accounts.some((a) => a.id === data.defaultId)) data.defaultId = account.id;
  persist();
  const { token: _t, ...info } = account;
  return { ok: true, account: info };
}

export function removeAccount(id: string) {
  data.accounts = data.accounts.filter((a) => a.id !== id);
  if (data.defaultId === id) data.defaultId = 'default';
  persist();
}
export function renameAccount(id: string, label: string) {
  if (id === CODEX_ID || id === AGY_ID) {
    if (!label.trim()) return;
    data.agentNames = { ...data.agentNames, [id]: label.trim().slice(0, 40) };
    return persist();
  }
  // The Claude Code login: a display name only, kept for this email so a /login switch to someone else drops it.
  if (id === 'default') {
    if (!defaultInfo.email || !label.trim()) return;
    data.loginNames = { ...data.loginNames, [defaultInfo.email]: label.trim() };
    return persist();
  }
  const a = data.accounts.find((x) => x.id === id);
  if (a && label.trim()) {
    a.label = label.trim();
    persist();
  }
}
export function setAccountColor(id: string, hex: string) {
  if ((!accountExists(id) && id !== CODEX_ID && id !== AGY_ID) || !isAccountColor(hex)) return;
  data.colors = { ...data.colors, [id]: hex.toLowerCase() };
  persist();
}
export function setDefaultAccount(id: string) {
  if (accountExists(id)) {
    data.defaultId = id;
    persist();
  }
}

/** Opens a terminal running `claude setup-token`: sign in to the account in the browser, copy the token. */
export function openSetupTokenTerminal() {
  spawn('wt.exe', ['-w', 'new', '--title', `${APP_NAME}: add a Claude account`, 'cmd', '/k', 'claude setup-token'], {
    detached: true,
    stdio: 'ignore',
  }).on('error', () => {
    spawn('cmd.exe', ['/c', 'start', 'cmd', '/k', 'claude setup-token'], { detached: true, stdio: 'ignore' });
  });
}

// ---- live usage and login changes --------------------------------------------------------------

export type UsageWindows = Record<string, { pct: number; resetsAt?: number }>;
const credFile = () => join(homedir(), '.claude', '.credentials.json');

/** The default login's current access token, read from Claude Code's own credentials file. Never
 *  refreshed here (that would rotate Claude Code's refresh token); an expired one is skipped. */
function defaultToken(): string | undefined {
  try {
    const o = JSON.parse(readFileSync(credFile(), 'utf8')).claudeAiOauth;
    if (!o?.accessToken || (o.expiresAt && o.expiresAt < Date.now() + 30_000)) return undefined;
    return o.accessToken as string;
  } catch {
    return undefined;
  }
}
function tokenOf(id: string): string | undefined {
  if (id === 'default') return defaultToken();
  return accountEnv(id).CLAUDE_CODE_OAUTH_TOKEN;
}

/** Accounts whose token the usage endpoint refused (setup-token tokens may lack the scope); not asked again. */
const usageRefused = new Set<string>();

/** The same read as Claude Code's /usage: 5-hour, weekly and per-model windows, pct 0-100, resetsAt in seconds. */
export async function fetchUsage(id: string): Promise<UsageWindows | undefined> {
  if (usageRefused.has(id)) return undefined;
  const token = tokenOf(id);
  if (!token) return undefined;
  try {
    const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: `Bearer ${token}`, 'anthropic-beta': 'oauth-2025-04-20' },
      signal: AbortSignal.timeout(15_000),
    });
    if (r.status === 401 || r.status === 403) {
      if (id !== 'default') usageRefused.add(id);
      return undefined;
    }
    if (!r.ok) return undefined;
    const j = (await r.json()) as Record<string, { utilization?: number; resets_at?: string } | null>;
    const out: UsageWindows = {};
    for (const [k, w] of Object.entries(j)) {
      if (w && typeof w === 'object' && typeof w.utilization === 'number') {
        const t = w.resets_at ? Date.parse(w.resets_at) : NaN;
        out[k] = { pct: w.utilization, resetsAt: Number.isFinite(t) ? Math.round(t / 1000) : undefined };
      }
    }
    return out;
  } catch {
    return undefined;
  }
}

/** Watches Claude Code's credentials file; when the signed-in account changes (`/login` in a
 *  terminal), re-reads who it is and calls `onSwitch`. Token refreshes rewrite the file too, so only
 *  a different email or org counts. */
export function watchDefaultLogin(onSwitch: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = async () => {
    await defaultReady;
    const s = await status(undefined);
    if (!s) return;
    if (s.email === defaultInfo.email && s.org === defaultInfo.org) return;
    defaultInfo = { id: 'default', label: nameOf(s.email) || 'Claude Code login', ...s };
    usageRefused.delete('default');
    onSwitch();
  };
  try {
    watch(join(homedir(), '.claude'), (_ev, name) => {
      if (name !== '.credentials.json') return;
      clearTimeout(timer);
      timer = setTimeout(() => void check(), 1500);
    });
  } catch {
    /* no ~/.claude yet */
  }
}
