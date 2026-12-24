// GitHub account per project (docs/systems/projects.md, GitHub; design G1-G4, 2026-12-11). The GitHub CLI keeps
// several logins (`gh auth login` once per account); a project picks one and its sessions run with that account's
// token (GH_TOKEN, which gh and, through gh's credential helper, git push both use) and its name and no-reply email
// as the commit author. Nothing switches globally: a terminal's active gh account is left alone. A project with no
// pick behaves as before (gh's active account). Work or personal: an account in any GitHub organisation is work.
// Tokens stay in main; the window only ever sees logins, names and kinds.
import { app } from 'electron';
import { execOff } from './exec';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type GhAccount = { login: string; name: string; id: number; kind: 'work' | 'personal'; org?: string; active: boolean };
/** What the window gets: the accounts, each project's pick (by project key), and each project's origin owner. */
export type GithubWire = { accounts: GhAccount[]; byProject: Record<string, string>; owners: Record<string, string> };

const tokens = new Map<string, string>();
let accounts: GhAccount[] = [];
let picks: Record<string, string> = {};
const owners: Record<string, string> = {};
let loaded = false;
let onChange: () => void = () => {};

const file = () => join(app.getPath('userData'), 'github.json');
const keyOf = (root: string) => root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

// gh and git start off the main thread (exec.ts): a few runs per account at startup would otherwise each block it.
function run(args: string[], env?: Record<string, string>, cwd?: string): Promise<string> {
  return execOff('gh', args, { env: { ...process.env, ...env }, cwd, timeout: 15_000 }).catch(() => '');
}
function git(args: string[], cwd: string): Promise<string> {
  return execOff('git', args, { cwd, timeout: 8_000 }).then((out) => out.trim(), () => '');
}

/** Reads the logins gh keeps, their tokens, profiles and organisations. Safe to call again (Add a GitHub account). */
export async function loadGithub(notify?: () => void) {
  if (notify) onChange = notify;
  lastLoad = Date.now();
  try {
    picks = JSON.parse(readFileSync(file(), 'utf8')).projects ?? {};
  } catch {
    picks = {};
  }
  const status = await run(['auth', 'status', '--json', 'hosts']);
  let list: { login: string; active: boolean }[] = [];
  try {
    list = (JSON.parse(status).hosts?.['github.com'] ?? []).filter((h: { state?: string }) => h.state === 'success');
  } catch {
    list = [];
  }
  const next: GhAccount[] = [];
  for (const h of list) {
    const token = (await run(['auth', 'token', '--user', h.login])).trim();
    if (!token) continue;
    tokens.set(h.login, token);
    const env = { GH_TOKEN: token };
    let user: { login?: string; id?: number; name?: string | null } = {};
    try {
      user = JSON.parse(await run(['api', 'user'], env));
    } catch {
      /* offline: login only */
    }
    let orgs: string[] = [];
    try {
      orgs = (JSON.parse(await run(['api', 'user/orgs'], env)) as { login: string }[]).map((o) => o.login);
    } catch {
      orgs = [];
    }
    next.push({ login: h.login, name: user.name || h.login, id: user.id ?? 0, kind: orgs.length ? 'work' : 'personal', org: orgs[0], active: !!h.active });
  }
  accounts = next;
  loaded = true;
  onChange();
}

export function githubWire(): GithubWire {
  return { accounts, byProject: picks, owners };
}

/** The account a project pushes as: its pick, else gh's active account (none known yet: undefined). */
export function githubFor(root: string | undefined): GhAccount | undefined {
  const pick = root ? picks[keyOf(root)] : undefined;
  return accounts.find((a) => a.login === pick) ?? accounts.find((a) => a.active);
}

/** The environment a session in this project gets: only when the project picked an account. git uses gh as its
 *  credential helper for github.com (git's own helpers for it are cleared first), so pushes go out as that account. */
export function githubEnv(root: string | undefined): Record<string, string> {
  const pick = root ? picks[keyOf(root)] : undefined;
  const a = pick ? accounts.find((x) => x.login === pick) : undefined;
  const token = pick ? tokens.get(pick) : undefined;
  if (!a || !token) return {};
  const email = a.id ? `${a.id}+${a.login}@users.noreply.github.com` : `${a.login}@users.noreply.github.com`;
  return {
    GH_TOKEN: token,
    GIT_AUTHOR_NAME: a.name,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: a.name,
    GIT_COMMITTER_EMAIL: email,
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.https://github.com.helper',
    GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'credential.https://github.com.helper',
    GIT_CONFIG_VALUE_1: '!gh auth git-credential',
  };
}

/** Pick an account for a project (null: back to gh's active account). */
export function setGithubPick(root: string, login: string | null, write: boolean) {
  const k = keyOf(root);
  if (login && accounts.some((a) => a.login === login)) picks[k] = login;
  else delete picks[k];
  if (write)
    try {
      writeFileSync(file(), JSON.stringify({ projects: picks }, null, 1));
    } catch {
      /* read-only: kept for this run */
    }
  onChange();
}

/** The GitHub owner of a project's origin remote ('acme-eng' for github.com/acme-eng/app), looked up once. */
export async function noteOwner(root: string) {
  const k = keyOf(root);
  if (k in owners) return;
  owners[k] = '';
  const url = await git(['remote', 'get-url', 'origin'], root);
  const m = /github\.com[:/]+([^/]+)\//i.exec(url);
  owners[k] = m ? m[1] : '';
  if (owners[k]) onChange();
}

/** gh.exe's full path from PATH (node-pty wants a file, not a bare name), for Add a GitHub account's in-app terminal. */
export function ghExecutable(): string {
  for (const dir of (process.env.PATH ?? '').split(';')) {
    const f = join(dir.trim(), 'gh.exe');
    if (dir.trim() && existsSync(f)) return f;
  }
  return 'gh.exe';
}

/** Reload the accounts (the picker opening), at most every 20 s: an account added in a terminal shows up. */
let lastLoad = 0;
export function reloadGithub() {
  if (Date.now() - lastLoad < 20_000) return;
  lastLoad = Date.now();
  void loadGithub();
}

export const githubLoaded = () => loaded;
