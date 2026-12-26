/// <reference types="electron-vite/node" />
import { nextFire } from '../core/cron';
import { killAllTerminals, killSessionTerminals, termRunning } from './terminals';
import { playbooksFor } from './playbooks';
import { githubEnv, githubWire, loadGithub, noteOwner } from './github';
import { addSample, addTurn, loadUsage } from './usage';
import { loadRecords } from './record';
import { walkServer } from '../core/walkthrough';
import { app, BrowserWindow, dialog, ipcMain, Menu, Notification, shell, globalShortcut } from 'electron';
import { handle, on, push as pushTo } from './ipc';
import type { Internal } from '../shared/ipc';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ANTIGRAVITY_GRADIENT, APP_NAME } from '../core/app';
import { CODEX_ID, watchCodex } from './codexAccount';
import { AGY_ID } from './agyAccount';
import { closeAllCodex } from '../core/codex';
import { waveFrame, WAVE_STILL } from '../core/wave';
import { runStatusLine, statusCommand } from './statusline';
import { execOff } from './exec';
import { invalidateConversations, pool, promptHistory } from './conversations';
import { closedNamesWriter, keepClosed } from './closednames';
import { pastChanged, stopWatching } from './ipc-servers';
import { customTitleFor, pickName, splitSwatch } from '../core/title';
import { transcriptFile, heldByTerminal, LIVE_MS, liveElsewhere, Session, type FollowSource, type Entry, type Hunk, type Pending, type PromptImage, type ResumePlan, type State, type WorkflowRun } from '../core/session';
import type { Engine } from '../core/engine';
import { createHash } from 'node:crypto';
import { CodexEngine } from '../core/codexEngine';
import { AcpEngine, acpInitialMode } from '../core/acpEngine';
import { cliTool, engineLabel, tokensShown } from '../core/tools';
import { Wrapup } from '../core/wrapup';
import { findByName } from '../core/orchestration';
import { relink, TEAM_NOTE_CAP } from '../core/orchestration';
import { doneToast, type ReviewState, STALL_MS } from '../core/goal';
import { goalAnswered, goalAround, goalOf, goalsWire, goalsWriter, restoreGoals, teamBusy } from './goals';
import { verifyAfterTurn, willVerify } from './orchestrate';
import { settingsMode } from '../core/settings';
import { humanPrompt, moveLinks, teamEvents, teamWire, type Watch, watchEvent } from './team';
import { dropGrants, secretsFor } from './secrets';
import { type Race, raceTurnEnded, raceTurnStarted, raceWire } from './race';
import { cleanWords, DEFAULT_WORDS, type Words } from '../core/words';
import {
  accountEnv,
  accountExists,
  accountLabel,
  defaultAccountId,
  listAccounts,
  loadAccounts,
  switchPlan,
  watchDefaultLogin,
} from './accounts';
import { loadHealth } from './projectsetup';
import { initServers, laneCrashed, laneServers, serverTool, stopLaneServers } from './devservers';
import { infoOf as worktreeInfoOf, inWorktreeDir, type WorktreeInfo } from './worktrees';
import { agentWire, type Conflict, type EntriesPatch, type LaneAsk, type LanePeek, type LanePin, type LaneStatus, type LaneSummary, type LanesWire, type LaterItem, type Meta, preview, type Recap, runWire, type TrustWarning, type WinAction, type WinInfo, type WirePending, type WireState } from './wire';
import { isChecking, projectTool, refineName, RENDERER_NOTE, scheduleRecord, warnClaims } from './agenttools';
import { MEMORY_NAMES } from '../core/memoryfiles';
import { planReset } from '../core/limits';
import { continueOn, handoffWire, onLimitHit, pollUsage, setCodexLimits, USAGE_EVERY } from './limits';
import { accountSeen } from './ipc-settings';
import { mapContext, projectBriefing, refreshFacts, siblingsText } from './briefing';
import { checkTrust, scanTrust } from './trust';
import './ipc-automode';
import './ipc-changes';
import './ipc-git';
import './ipc-plans';
import './ipc-review';
import './ipc-start';
import { cancelOpinion } from './opinions';
import { closeCouncil } from './council';
import { projectForFolder, railMode, seedProjects, userProjects } from './userprojects';
import { conflictsOf, editHunks, existingLines, markSeen, normPath, pendingConflict, recapOf } from './conflicts';
import { demoAgentTicker, seedDemo } from './demo';
import { demoGithub, killGhLoginPty } from './ipc-usage';
import { killSetupTokenPty } from './ipc-accounts';
import { changeRevOf, dropChangeStats } from './ipc-session';
import { dropIfUntouched } from './ipc-worktrees';
import { fileWatches, gitAt } from './ipc-files';
import { laterWriter } from './laterwriter';
import { listeners, pidsWriter, scanPorts, writePids } from './ports';
export type { AgentWire, ChangeStat, Conflict, DirEntry, EntriesPatch, FileDiff, FileView, LaneAsk, LanePeek, LanePin, LaneStatus, LaneSummary, LanesWire, LaterItem, Meta, ModelUse, Recap, ResumeScope, RevertRequest, RevertResult, SaveResult, SessionSummary, StatsRange, TrustWarning, UsageStats, WinAction, WinInfo, WirePending, WireState, WorkflowAgentWire, WorkflowRunWire, WorktreeInfo } from './wire';
export type { AutoBuiltin, AutoEntry, AutoModeInfo, AutoOp, AutoSection, AutoSource, MemoryToggles } from './ipc-automode';
export type { CommitInfo, PrInfo } from './ipc-git';
export type { ConfigRow, OutputStyleRow, PermBehavior, PermRules, PermSource, SessionInfo, StatusInfo } from './ipc-settings';
export type { FoundServer, PreviewRow, ServerRow, ServersOverview } from './ipc-servers';
export type { GithubWire, UsageRow, UsageWire } from './ipc-usage';
export type { HookRow, HookSource, ModelSuccessor, PlanInfo } from './ipc-plans';
export type { OutsideChange, OutsideEdit } from './ipc-changes';
export type { RailMode, UserProject } from './userprojects';
export type { RecentProject } from './ipc-start';
export type { LaneCheck, RecordItem, RecordWire } from './agenttools';

// Screenshot and demo runs get their own throwaway profile: they never touch your lanes, accounts or
// cache, and they can run while your real Preamp is open.
export const DEMO_PROFILE = process.env.QUILL_SNAPSHOT || process.env.QUILL_DEMO ? join(app.getPath('temp'), `quill-demo-${process.pid}`) : undefined;
if (DEMO_PROFILE) {
  app.setPath('userData', DEMO_PROFILE);
  app.on('will-quit', () => {
    try {
      rmSync(DEMO_PROFILE, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  });
}

/** A profile named on the command line (--user-data-dir): a throwaway one, or a second one on purpose. */
export const OWN_PROFILE = app.commandLine.getSwitchValue('user-data-dir') || undefined;
if (OWN_PROFILE && !DEMO_PROFILE) app.setPath('userData', resolve(OWN_PROFILE));
// Accounts, saved secrets and open sessions of an install from before the rename stay where they are: Electron would
// otherwise take the new package name's folder and start empty. Never from a named profile: it would write into yours.
const OLD_DATA = join(app.getPath('appData'), 'quill');
if (!DEMO_PROFILE && !OWN_PROFILE && ['lanes.json', 'accounts.json'].some((f) => existsSync(join(OLD_DATA, f)))) app.setPath('userData', OLD_DATA);

const here = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- lanes

export type Lane = {
  id: string;
  session: Engine;
  /** The project you put it in (src/main/userprojects.ts); undefined = Unsorted. Never changes with its folder. */
  projectId?: string;
  /** A usage limit was hit: the account it hit and the accounts offered to carry on with (cleared by the next turn). */
  handoff?: { from: string; options: string[] };
  /** Compact: a handoff note, then the compaction around it (ADR 0049). Not saved. */
  wrapup: Wrapup;
  /** The conversation it continues (Continue on...), for the window to bring your note on that one along. */
  noteFrom?: string;
  /** The lane it was made from (Continue on...). Not saved: ids are given out again after a restart. */
  continues?: string;
  meta: Meta;
  name?: string;
  /** Picked tab colour (#rrggbb). */
  color?: string;
  /** Pinned to the top of its group in the rail. */
  pinned?: boolean;
  /** Prompts saved for later in this session (the prompt's Later tier), newest first. */
  later: LaterItem[];
  /** A turn finished while you weren't looking at this lane. */
  unseen: boolean;
  finishedAt?: number;
  lastStatus: LaneStatus;
  wasBusy: boolean;
  /** The record pass waiting for this session to stay quiet (recordCommits), and the turn it last read. */
  recordTimer?: ReturnType<typeof setTimeout>;
  /** The session's cost already recorded per conversation (costs.json), so each finished turn adds only its own. */
  costSeen?: number;
  /** The card this session pinned to the suggestions widget (pin_card tool), until it expires. */
  pin?: LanePin;
  /** Tokens counted into the usage log so far (usage.ts). */
  usageTokSeen?: number;
  /** Files this session claimed (claim_files), files it was warned about, and whether it was asked to hand off. */
  claims?: Set<string>;
  /** Map entries already added to this session's prompts (promptContext), so each file is given once. */
  mapGiven?: Set<string>;
  claimWarned?: Set<string>;
  claimSeen?: number;
  /** The session it works for (spawn_agent, link_sessions, Pair; ADR 0032): its orchestrator. */
  orchestratorId?: string;
  /** You chose 'allow orchestration in this session': it spawns and messages sessions without asking. */
  allowOrchestration?: boolean;
  /** Its team (team.ts): sessions linked as equals (both ways), what it is for, and the note when it holds the team's. */
  peers?: string[];
  role?: string;
  teamNote?: string;
  /** Agent messages in its team since your last prompt there (takeHop), and whether its orchestrator heard they ran out. */
  peerHops?: number;
  hopsTold?: boolean;
  /** Sessions whose turns wake this one, how often they did since your last prompt here, and paused at the cap. */
  watches?: Map<string, Watch>;
  watchWakes?: number;
  watchPaused?: boolean;
  /** Sessions a running wait_for_sessions waits on. */
  waitingOn?: Set<string>;
  /** Its running turn was stopped (Esc, Stop all, an agent's stop). */
  stopped?: boolean;
  /** The race it runs in (/race, src/main/race.ts), shared with the other racer. */
  race?: Race;
  /** When a message was typed into it by another session (work_with_session, spawn_agent), until its turn starts. */
  pendingTurn?: number;
  /** Orchestration boxes for this session, one at a time (gate()). */
  gateChain?: Promise<void>;
  /** Verify before done is on (Session menu): failed checks after a turn, the touched count last checked, running. */
  verify?: { tries: number; seen: number; running?: boolean; /** Switched on by a goal (goals.ts): after every turn, whatever tools it used. */ always?: boolean };
  /** Under a goal: the last check here and the code it was of (workKey), what its Lead looked at last, where that review stands. */
  checked?: { key: string; cmd: string; ok: boolean; at: number; ms: number };
  inspectedKey?: string;
  review?: ReviewState;
  /** This turn told you about its goal already (ready, a plan, a question): its end is no news. */
  goalSaid?: boolean;
  /** A box waiting for you while the window is away, until it is told or answered. */
  stallTimer?: ReturnType<typeof setTimeout>;
  recordAt?: number;
  unsub: () => void;
  /** The lane's current Claude process (one per lane, long-lived). */
  pid?: number;
  /** The account the running Claude process was started with. A switch waits while background tasks run, so this can
   *  differ from meta.accountId for a while; its usage numbers belong to this one. */
  procAccount?: string;
  /** The briefing this conversation started with (sid: its conversation), reused on every restart of it. */
  frozenBrief?: { sid?: string; text?: string };
  /** Generated title (refineName) or one the app gave; name and customTitle() win over it. */
  autoName?: string;
  titling?: boolean;
  /** Engine.resets when last saved. */
  resets: number;
  /** How many transcript entries you had seen when you last looked at this lane. */
  seen?: number;
  recap?: Recap;
  trust: TrustWarning[];
  ports: { port: number; name: string }[];
  /** The last turn stopped with an error; stays until the session runs again. */
  errored: boolean;
  /** The conversation id this lane holds right now, and whether it writes it itself (not following). */
  heldId?: string;
  heldOwn?: boolean;
  /** The ask on screen and when it started waiting. */
  pendingId?: number;
  waitingSince?: number;
  /** When each file this lane edited was last edited (live turns only; loaded history counts as old). */
  touchedAt: Map<string, number>;
  touchedSeen: number;
  /** The lastEdit.seq the change counts were last dropped for. */
  editSeen?: number;
  /** The folder is someone else's repo: its project rules and hooks, until you answer the trust box. */
  trustNote?: TrustNote;
  /** The user's status line output for this session (statusLine.command), its input key and when it ran. */
  statusLine?: string;
  slKey?: string;
  slAt?: number;
  slRunning?: boolean;
  /** transcriptPathOf()'s answer for this conversation id and folder, and when it was looked up. */
  transcript?: { key: string; path?: string; at: number };
  /** inferRoot()'s answer and the paths it was worked out from (paths.length, first and last). */
  rootMemo?: { key: string; root: string };
  /** The project inferRoot() found last time (saved), used while this run's paths name none: a restored conversation
   *  may load without the tool calls that found it (compacted away). */
  savedRoot?: string;
};

/** A folder that isn't yours (a cloned repo): what its project settings switch on without asking. */
export type TrustNote = { dir: string; allow: string[]; hooks: string[]; mcp: string[]; files: string[] };

export const DEV = existsSync('C:\\Dev') ? 'C:\\Dev' : app.getPath('home');
export const GROUPS = new Set(['personal', 'internal', 'clients']); // C:\Dev\Personal\<project> etc.

export let win: BrowserWindow | undefined;
export const lanes: Lane[] = [];
let focusedId = '';
let nextLane = 1;

const focused = () => lanes.find((l) => l.id === focusedId) ?? lanes[0];
/** Lanes on screen as split panes (the focused one is always among them). */
let visible: string[] = [];
/** False while another screen (Usage, Servers, Council) covers the panes. */
let panesOnScreen = true;
const shown = () => {
  const ids = visible.filter((id) => lanes.some((l) => l.id === id));
  const f = focused();
  if (f && !ids.includes(f.id)) ids.unshift(f.id);
  return ids.map((id) => lanes.find((l) => l.id === id)!);
};
/** The lane an IPC call names, or the focused one. Legacy, read-only listing only: new handlers take the id first and use byId (ADR 0006). */
export const laneOr = (laneId?: string) => (laneId && lanes.find((l) => l.id === laneId)) || focused();
/** The lane an action names; no fallback, so an action can never land on a different lane. */
// Deliberate: actions look sessions up by id, never fall back to the focused one; see docs/decisions/0006-ipc-actions-name-the-session.md
export const byId = (laneId: unknown) => (typeof laneId === 'string' ? lanes.find((l) => l.id === laneId) : undefined);
const onScreen = (l: Lane) => panesOnScreen && shown().some((x) => x.id === l.id);

/** Every git call here only reads: never take .git/index.lock, so a session's own git add/commit never collides with a refresh. */
export const GIT_ENV = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };

/** Branch and the uncommitted dot (new files count), re-read off the main thread: on window focus,
 *  on focusing a session, at a turn's end, and on the 15s timer, so neither goes stale between turns.
 *  One read per repo root at a time (sessions often share one), answers kept maxAge ms. */
export const gitRun = (cwd: string, args: string[]) => execOff('git', args, { cwd, env: GIT_ENV, timeout: 10_000 });
type GitInfo = { branch?: string; dirty: boolean };
const gitInfos = new Map<string, { at: number; info: GitInfo }>();
const gitReads = new Map<string, Promise<GitInfo>>();
function gitInfoOf(root: string, maxAge: number): Promise<GitInfo> {
  const k = root.toLowerCase();
  const c = gitInfos.get(k);
  if (c && Date.now() - c.at < maxAge) return Promise.resolve(c.info);
  let p = gitReads.get(k);
  if (p) return p;
  p = Promise.all([gitRun(root, ['rev-parse', '--abbrev-ref', 'HEAD']), gitRun(root, ['status', '--porcelain'])])
    .then(([branch, status]): GitInfo => ({ branch: branch.trim(), dirty: status.trim() !== '' }), (): GitInfo => ({ dirty: false }))
    .then((info) => {
      gitInfos.set(k, { at: Date.now(), info });
      gitReads.delete(k);
      return info;
    });
  gitReads.set(k, p);
  return p;
}
/** A worktree session's branch, ahead / behind and merged state, read like gitInfoOf (cached, one read per folder). */
const wtInfos = new Map<string, { at: number; info?: WorktreeInfo }>();
const wtReads = new Map<string, Promise<WorktreeInfo | undefined>>();
function worktreeOf(root: string, maxAge: number): Promise<WorktreeInfo | undefined> {
  if (!inWorktreeDir(root)) return Promise.resolve(undefined);
  const k = root.toLowerCase();
  const c = wtInfos.get(k);
  if (c && Date.now() - c.at < maxAge) return Promise.resolve(c.info);
  let p = wtReads.get(k);
  if (p) return p;
  p = worktreeInfoOf(gitRun, root).then((info) => {
    wtInfos.set(k, { at: Date.now(), info });
    wtReads.delete(k);
    return info;
  });
  wtReads.set(k, p);
  return p;
}
/** maxAge: reuse a root's answer this fresh (0 = read now, e.g. a turn just ended); which: the lanes to refresh. */
export async function refreshGit(only?: Lane, maxAge = 0, which: (l: Lane) => boolean = () => true) {
  // Demo sessions sit in stand-in folders (not repos); their branches are seeded and must not be wiped.
  if (DEMO) return;
  let changed = false;
  await pool(only ? [only] : lanes.filter(which), 4, async (l) => {
    const root = l.meta.root;
    const [info, wt] = await Promise.all([gitInfoOf(root, maxAge), worktreeOf(root, maxAge)]);
    if (l.meta.root !== root || !lanes.includes(l)) return;
    if (info.branch !== l.meta.branch || info.dirty !== l.meta.dirty) {
      l.meta.branch = info.branch;
      l.meta.dirty = info.dirty;
      changed = true;
    }
    if (JSON.stringify(wt) !== JSON.stringify(l.meta.worktree)) {
      l.meta.worktree = wt;
      changed = true;
    }
  });
  if (changed) push();
}

/** For a lane started in C:\Dev, the project is the folder Claude most recently worked in below it. Runs on
 *  every stream delta: memoized on the paths it reads, and its folder checks are cached. */
function inferRoot(l: Lane): string {
  const cwd = l.meta.cwd;
  if (resolve(cwd).toLowerCase() !== resolve(DEV).toLowerCase()) return cwd;
  const paths = l.session.state.paths;
  const key = `${paths.length}|${paths[0] ?? ''}|${paths[paths.length - 1] ?? ''}`;
  if (l.rootMemo?.key === key) return l.rootMemo.root;
  let found = cwd;
  for (let i = paths.length - 1; i >= 0; i--) {
    const rel = relative(cwd, paths[i]);
    if (!rel || rel.startsWith('..') || /^[A-Za-z]:/.test(rel)) continue;
    const parts = rel.split(/[\\/]/);
    const take = GROUPS.has(parts[0].toLowerCase()) ? 2 : 1;
    if (parts.length <= take && !isDirCached(join(cwd, ...parts))) continue; // a file directly in C:\Dev
    const root = join(cwd, ...parts.slice(0, take));
    if (isDirCached(root)) {
      found = root;
      break;
    }
  }
  if (found === cwd && l.savedRoot && isDirCached(l.savedRoot)) found = l.savedRoot;
  l.rootMemo = { key, root: found };
  return found;
}
export const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
export const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
/** isDir() answers for inferRoot: a folder kept 30 s (project folders rarely go), a miss 3 s (Claude may be creating it). */
const dirSeen = new Map<string, { at: number; yes: boolean }>();
const isDirCached = (p: string) => {
  const k = p.toLowerCase();
  const c = dirSeen.get(k);
  if (c && Date.now() - c.at < (c.yes ? 30_000 : 3000)) return c.yes;
  const yes = isDir(p);
  if (dirSeen.size > 500) dirSeen.clear();
  dirSeen.set(k, { at: Date.now(), yes });
  return yes;
};

export function setRoot(l: Lane, root: string) {
  const changed = l.meta.root !== root || !l.trust;
  l.meta.root = root;
  // The project briefing reads recent commits and uncommitted files from a cache: fill it before Claude starts.
  const project = repoRootOf(l);
  if (project) void refreshFacts(project);
  // Has an instruction file its agent reads (CLAUDE.md, AGENTS.md, GEMINI.md): checked off the main thread.
  void Promise.all(MEMORY_NAMES[l.session.kind].map((f) => stat(join(root, f)).then(() => true, () => false)))
    .then((found) => {
      const has = found.includes(true);
      if (l.meta.root !== root || has === l.meta.hasMemory) return;
      l.meta.hasMemory = has;
      push();
    });
  void refreshGit(l); // branch / dirty, off the main thread
  if (changed && l.trust) void scanTrust(l);
}

export function statusOf(l: Lane): LaneStatus {
  const s = l.session.state;
  if (s.pending) return 'waiting';
  if (s.busy) return 'working';
  if (l.errored) return 'error';
  // Any session that has run a turn stays finished (unread shows separately); idle is only for blank ones.
  return s.entries.length || s.sessionId ? 'done' : 'idle';
}

const mins = (ms: number) => {
  const m = Math.round(ms / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : `${Math.round(m / 60)}h ago`;
};
const elapsed = (from?: number) => {
  const s = Math.floor((Date.now() - (from ?? Date.now())) / 1000);
  return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m` : `${s}s`;
};
/** First line of a reply that says something: list markers stripped, short heading-like lines skipped. */
const gists = new Map<string, string | undefined>();
function gistOf(text: string): string | undefined {
  // Every idle card asks for its last reply's gist on every push: work it out once per reply text.
  if (gists.has(text)) return gists.get(text);
  if (gists.size > 500) gists.clear();
  const g = gistOfText(text);
  gists.set(text, g);
  return g;
}
function gistOfText(text: string): string | undefined {
  const lines = text.split('\n').map((x) => x.trim()).filter(Boolean);
  const clean = (x: string) => x.replace(/^(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)+/, '').replace(/[`*_#>[\]]/g, '').trim();
  const heading = (x: string) => /^#{1,6}\s/.test(x) || (/:$/.test(x) && x.length < 50) || /^\*\*[^*]{1,48}\*\*:?$/.test(x);
  const pick = lines.find((x) => !heading(x) && clean(x)) ?? lines[0];
  return pick ? clean(pick).slice(0, 100) || undefined : undefined;
}
/** When the session last did something (a resumed session has no finish time of its own yet). */
export function lastAt(l: Lane): number | undefined {
  if (l.finishedAt) return l.finishedAt;
  const e = findLast(l.session.state.entries, (x) => 'at' in x && !!x.at);
  return e && 'at' in e && e.at ? new Date(e.at).getTime() : undefined;
}
/** The newest entry that matches, walked back from the end (no reversed copy of the transcript). */
function findLast(entries: Entry[], ok: (e: Entry) => boolean): Entry | undefined {
  for (let i = entries.length - 1; i >= 0; i--) if (ok(entries[i])) return entries[i];
  return undefined;
}
/** MCP tool names the way Claude Code prints them (same rule as the renderer's toolName). */
const mcpName = (t: string) => {
  const m = /^mcp__(.+?)__(.+)$/.exec(t);
  return m ? `${m[1].replace(/^claude_ai_/i, '').toLowerCase()} - ${m[2]} (MCP)` : t;
};
const HOUR = 3_600_000;
/** Card overlap badges: only while the other session is active or edited that file in the last hour. */
function liveConflicts(l: Lane): Conflict[] {
  const all = conflictsOf(l);
  if (!all.length) return all;
  return all.filter((c) => {
    const o = lanes.find((x) => x.id === c.id);
    if (!o) return false;
    if (o.session.state.busy || o.session.state.pending) return true;
    const t = o.touchedAt.get(normPath(c.file));
    return !!t && Date.now() - t < HOUR;
  });
}

export const customTitle = (l: Lane): string | undefined => customTitleFor(engineOf(l), l.session.state.title, l.session.state.inheritedTitle);

/** The title Claude Code stored for the conversation, without the folder prefix it often carries ('dev: ...'). */
export function storedTitle(l: Lane): string | undefined {
  const t = l.session.state.title?.replace(/\s+/g, ' ').trim();
  if (!t) return undefined;
  const folder = base(l.meta.cwd).toLowerCase();
  const short = t.toLowerCase().startsWith(`${folder}:`) ? t.slice(folder.length + 1).trim() : t;
  return short && short.toLowerCase() !== folder ? short : undefined;
}

/** The project folder whose board a session uses: its root, unless that is the Dev folder itself (no project). */
/** A session's process environment: its Claude account, and its project's GitHub account when the project picked one. */
export function laneEnv(l: Lane): Record<string, string> {
  return { QUILL_LANE: l.id, ...accountEnv(l.meta.accountId), ...githubEnv(repoRootOf(l) ?? l.meta.root) };
}

export function repoRootOf(l: Lane): string | undefined {
  const r = l.meta.root;
  if (!r || r.replace(/[\\/]+$/, '').toLowerCase() === DEV.replace(/[\\/]+$/, '').toLowerCase()) return undefined;
  return projectHome(r) ?? r;
}

/**
 * A folder's project (docs/systems/projects.md): when the folder is a linked git worktree, the repo's main checkout, so
 * every worktree of one repo is one project (one rail group, one board, one hub). Read once per folder with
 * `git rev-parse --git-common-dir`; undefined until known (a push follows), or when the folder is its own main checkout.
 */
const homes = new Map<string, string | null>();
export const folderKey = (p: string) => resolve(p).replace(/[\\/]+$/, '').toLowerCase();
/** The same folder however it is written (short 8.3 names, case, slashes): for comparing git's paths with ours. */
export const sameFolder = (a: string, b: string) => {
  const real = (p: string) => {
    try {
      return realpathSync.native(p);
    } catch {
      return p;
    }
  };
  return folderKey(real(a)) === folderKey(real(b));
};
export function projectHome(root: string): string | undefined {
  const k = folderKey(root);
  const got = homes.get(k);
  if (got !== undefined) return got ?? undefined;
  homes.set(k, null);
  void gitAt(root)(['rev-parse', '--path-format=absolute', '--git-common-dir'])
    .then((out) => {
      const common = resolve(out.trim());
      if (basename(common).toLowerCase() !== '.git') return;
      const main = dirname(common);
      if (sameFolder(main, root)) return;
      homes.set(k, main);
      push();
    })
    .catch(() => {});
  return undefined;
}

/** ask_session: finds the other session by name (exact, then starts with, then contains) and asks it a side question. */
export async function askSession(from: Lane, name: string, question: string): Promise<{ ok: boolean; text: string }> {
  const others = lanes.filter((x) => x !== from);
  const to = findByName(others, name, laneName);
  if (!to) return { ok: false, text: `No open session called "${name}". Open sessions: ${others.map((x) => laneName(x)).join(', ') || 'none'}.` };
  const who = laneName(from);
  to.session.note(`${who} asked: ${question.replace(/\s+/g, ' ').slice(0, 140)}`);
  const r = await to.session.btw(`A question from another session, "${who}", which is working in ${from.meta.root}. Answer it from what you know in this conversation; say plainly if you do not know.\n\n${question}`);
  if (r.error) return { ok: false, text: `${laneName(to)} could not answer: ${r.error}` };
  return { ok: true, text: `${laneName(to)} answered:\n\n${r.text ?? '(no answer)'}` };
}

export function laneName(l: Lane): string {
  const first = l.session.state.entries.find((e) => e.kind === 'user');
  return pickName({ rename: l.name, customTitle: customTitle(l), autoName: l.autoName, storedTitle: storedTitle(l), firstPrompt: first && 'text' in first ? first.text : undefined });
}

/**
 * The window title, set only here: '(2) <mark> Viewed session - Sessions' while 2 need you, else no count.
 * The mark is the Fine wave (ADR 0024): it rolls while the focused session works (a timer that runs
 * only then, 240 ms, sampling the shared clock so it stays in phase with the rail; faster kept the taskbar
 * redrawing), else that state's still shape.
 */
let lastTitle = '';
let titleTimer: NodeJS.Timeout | undefined;
function updateTitle() {
  if (!win || win.isDestroyed()) {
    clearInterval(titleTimer);
    titleTimer = undefined;
    return;
  }
  const n = lanes.filter((l) => { const st = statusOf(l); return st === 'waiting' || st === 'error'; }).length;
  const f = lanes.length ? focused() : undefined;
  const st = f ? statusOf(f) : undefined;
  if (st === 'working' && !titleTimer) titleTimer = setInterval(updateTitle, 240);
  else if (st !== 'working' && titleTimer) {
    clearInterval(titleTimer);
    titleTimer = undefined;
  }
  const mark = st ? (st === 'working' ? waveFrame() : WAVE_STILL[st]) : '';
  const t = `${n ? `(${n}) ` : ''}${f ? `${mark} ${laneName(f)} - ` : ''}${APP_NAME}`;
  if (t !== lastTitle) win.setTitle((lastTitle = t));
}

export const followWhere = (src: FollowSource) => (src === 'terminal' ? 'the terminal' : 'another session');

/** A session's servers: the app's own (dev_server) first, then the ones found under its Claude process. */
function portsOf(l: Lane): LaneSummary['ports'] {
  const own = laneServers(l.id).map((s) => ({ port: s.port, name: s.name, server: s.id, ...(s.status === 'starting' && { starting: true }) }));
  return own.length ? [...own, ...l.ports.filter((p) => !own.some((o) => o.port === p.port))] : l.ports;
}
/**
 * Its turn ends are reported somewhere as its task done: a team's worker, a racer, one that is watched or verified. A
 * note's turn would count as one, so there Compact is the bare /compact, between turns (ADR 0049).
 */
const completionWatched = (l: Lane) => !!(l.orchestratorId || l.race || l.verify || lanes.some((x) => x.watches?.has(l.id) || x.waitingOn?.has(l.id)));
export function summary(l: Lane): LaneSummary {
  const s = l.session.state;
  const status = statusOf(l);
  const ctxPct = Math.round((s.ctxTokens / s.ctxMax) * 100);
  const wrapup = l.wrapup.wire;
  return {
    id: l.id,
    name: laneName(l),
    // Not from laneName(): an emoji opening a prompt or a generated title is no swatch (ADR 0041).
    swatch: splitSwatch(l.name || customTitle(l) || '').swatch || undefined,
    root: l.meta.root,
    ...teamWire(l),
    goalId: goalAround(l)?.id,
    race: raceWire(l),
    verify: l.verify ? (l.verify.running ? 'running' : 'on') : undefined,
    checking: isChecking(l) || undefined,
    engine: engineOf(l),
    handoff: l.handoff ? handoffWire(l.handoff) : undefined,
    noteFrom: l.noteFrom,
    continues: l.continues,
    home: l.meta.root ? projectHome(l.meta.root) : undefined,
    branch: l.meta.branch,
    status,
    wrapup,
    compactBare: completionWatched(l) || undefined,
    loading: s.loading ? true : undefined,
    now: wrapup && wrapup.row === undefined && !s.pending ? wrapup.line : s.follow?.waiting ? `waiting for you in ${followWhere(s.follow.source)}` : s.busy && !s.pending ? (() => { const t = s.trace.at(-1); return t ? `${mcpName(t.name)} ${t.summary}`.slice(0, 90) : undefined; })() : undefined,
    model: s.model,
    gist: !s.busy ? (() => {
      const e = findLast(s.entries, (x) => x.kind === 'assistant');
      return e && 'text' in e ? gistOf(e.text) : undefined;
    })() : undefined,
    startedAt: s.startedAt,
    finishedAt: lastAt(l),
    waitingSince: s.pending ? l.waitingSince : undefined,
    waitingMore: s.pending ? s.waiting : 0,
    unread: l.unseen,
    pin: l.pin && l.pin.expires > Date.now() ? l.pin : undefined,
    compacting: s.compacting ? true : undefined,
    crons: s.crons?.length ? s.crons.map((c) => ({ ...c, next: nextFire(c.schedule) })).sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity)) : undefined,
    limited: s.autoContinueAt !== undefined ? true : undefined,
    ctxPct,
    ctxTokens: tokensShown(s.ctxTokens),
    ctxMax: s.ctxMax,
    waitingTool: s.pending?.tool,
    waitingId: s.pending?.id,
    waitingSummary: s.pending?.summary,
    waitingPath: typeof s.pending?.input?.file_path === 'string' ? s.pending.input.file_path : typeof s.pending?.input?.path === 'string' ? s.pending.input.path : undefined,
    waitingPlain: s.pending ? s.pending.tool !== 'ExitPlanMode' && s.pending.tool !== 'AskUserQuestion' : undefined,
    blank: s.entries.length === 0 && !s.sessionId,
    seed: normPath(l.meta.worktree?.repo ?? l.meta.root),
    color: l.color,
    provisional: !l.name && !l.autoName && !customTitle(l) && !storedTitle(l) && s.entries.some((e) => e.kind === 'user'),
    error: status === 'error' ? (() => {
      const e = findLast(s.entries, (x) => x.kind === 'error');
      return e && 'text' in e ? e.text.split('\n')[0].slice(0, 140) : undefined;
    })() : undefined,
    ports: portsOf(l),
    termBusy: termRunning(l.id) || undefined,
    crashed: (() => {
      const c = laneCrashed(l.id);
      return c.length ? c.map((s) => ({ server: s.id, name: s.name, port: s.port, code: s.code })) : undefined;
    })(),
    worktree: l.meta.worktree,
    projectId: l.projectId,
    pinned: l.pinned,
    // While it loads too: sessionId is bound only once the transcript is in, and until then the sidebar would list it twice.
    sessionId: s.sessionId ?? s.loading?.sessionId,
    conflicts: liveConflicts(l),
    trust: l.trust,
    accountId: l.meta.accountId,
    accountLabel: l.meta.accountLabel,
    later: l.later,
    agents: s.agents.filter((a) => a.status === 'running').length,
    agentTypes: s.agents.filter((a) => a.status === 'running').map((a) => a.name),
    shells: s.tasks.filter((t) => t.status === 'running').length,
    following: s.follow ? (s.follow.idle ? 'idle' : 'live') : undefined,
    workflow: runProgress(s.workflows),
    changeRev: changeRevOf(l),
    peek: peekOf(l),
    ask: askOf(l),
    v: 0, // set by lanesWire
  };
}

/** The preview card's live tail: this many latest activity lines. */
const PEEK_TAIL = 5;
/** The preview card's diff: at most this many lines across its hunks. */
const ASK_LINES = 14;

/** The rail's preview card data: a few lines walked back from the end of the transcript, never the whole of it. */
function peekOf(l: Lane): LanePeek {
  const s = l.session.state;
  const tail: LanePeek['tail'] = [];
  const entries = s.entries;
  let asked: string | undefined;
  for (let i = entries.length - 1; i >= 0 && tail.length < PEEK_TAIL; i--) {
    const e = entries[i];
    if (e.kind === 'tools') {
      for (let j = e.calls.length - 1; j >= 0 && tail.length < PEEK_TAIL; j--) {
        const c = e.calls[j];
        const head = `${c.label ?? mcpName(c.name)}${c.arg ? `(${c.arg})` : c.label ? '' : ` ${c.summary}`}`.slice(0, 120);
        const sub = c.status === 'running' ? 'Running…' : c.rejected ? 'Rejected' : c.result?.summary ?? c.result?.body?.find((x) => x.trim());
        tail.unshift({ head, sub: sub?.slice(0, 120), tone: c.status === 'running' ? 'run' : c.status === 'error' ? 'err' : undefined });
      }
    } else if (e.kind === 'assistant' && !e.narration && e.text.trim()) {
      const g = gistOf(e.text);
      if (g) tail.unshift({ head: g, tone: 'text' });
    } else if (e.kind === 'user') {
      asked = e.text;
      break; // only this turn's work
    }
  }
  const r = l.meta.root.replace(/\\/g, '/').toLowerCase().replace(/\/$/, '') + '/';
  const edited = s.touched.map((p) => p.replace(/\\/g, '/')).map((p) => (p.toLowerCase().startsWith(r) ? p.slice(r.length) : p));
  return {
    prompt: (s.lastPrompt ?? asked)?.trim().slice(0, 160) || undefined,
    tail,
    edited: edited.slice(-6),
    editedN: edited.length,
    mode: s.mode,
    effort: s.effort !== 'default' ? s.effort : s.settingsEffort,
    shells: s.tasks.filter((t) => t.status === 'running').length,
    queued: s.queue.length,
  };
}

/** A plain tool permission as the preview card draws it; plans, questions and dialogs need the session open. */
function askOf(l: Lane): LaneAsk | undefined {
  const p = l.session.state.pending;
  if (!p || p.dialog || p.tool === 'ExitPlanMode' || p.tool === 'AskUserQuestion') return undefined;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const c = cliTool(p.tool, p.input, l.meta.root, app.getPath('home'));
  const file = basename(str(p.input.file_path) || str(p.input.notebook_path));
  const big = (v: unknown) => typeof v === 'string' && v.length > 200_000;
  const tooLarge = big(p.input.old_string) || big(p.input.new_string) || big(p.input.content);
  // As the permission box (Prompts alwaysLabel): edits get 'allow all edits' unless Claude Code suggests something else.
  const sugg = (p.suggestions ?? []) as { type?: string; mode?: string }[];
  const setMode = sugg.find((x) => x.type === 'setMode');
  const editsMode = !tooLarge && (sugg.length ? setMode?.mode === 'acceptEdits' : /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(p.tool));
  let hunks = editHunks(p);
  let cut = 0;
  if (hunks) {
    let left = ASK_LINES;
    const kept: Hunk[] = [];
    for (const h of hunks) {
      if (left <= 0) {
        cut += h.lines.length;
        continue;
      }
      kept.push({ ...h, lines: h.lines.slice(0, left) });
      cut += Math.max(0, h.lines.length - left);
      left -= h.lines.length;
    }
    hunks = kept;
  }
  const body = p.tool === 'Bash' || p.tool === 'PowerShell' ? str(p.input.command) : p.tool === 'WebFetch' ? str(p.input.url) : p.tool === 'Write' ? str(p.input.content).split('\n').slice(0, ASK_LINES).join('\n') : '';
  const question =
    p.tool === 'Edit' || p.tool === 'MultiEdit'
      ? `Do you want to make this edit to ${file}?`
      : p.tool === 'Write'
        ? `Do you want to ${existingLines(p) == null ? 'create' : 'overwrite'} ${file}?`
        : p.tool === 'WebFetch'
          ? `Do you want to allow ${engineLabel(engineOf(l) ?? 'claude')} to fetch this content?`
          : 'Do you want to proceed?';
  return { label: c.label, arg: c.arg, body: body ? body.slice(0, 600) : undefined, hunks, cut, question, editsMode };
}

/** The rail's workflow progress: the phase at work (first with a running agent, else first with a queued one, else the last). */
function runProgress(runs: WorkflowRun[]): LaneSummary['workflow'] {
  const r = runs.filter((x) => x.status === 'running').at(-1);
  if (!r) return undefined;
  const names = [...new Set([...r.phases.map((p) => p.title), ...r.agents.map((a) => a.phase)])];
  const of = (p: string) => r.agents.filter((a) => a.phase === p);
  const phase = names.find((p) => of(p).some((a) => a.state === 'running')) ?? names.find((p) => of(p).some((a) => a.state === 'queued')) ?? names.at(-1) ?? '';
  const here = of(phase);
  return { phase, done: here.filter((a) => a.state === 'done').length, total: here.length, failed: r.agents.filter((a) => a.state === 'failed').length, index: Math.max(1, names.indexOf(phase) + 1), phases: Math.max(1, names.length) };
}

/** One ask for the window; conflict is only worked out for the front ask (the box that shows it). */
function wirePending(p: Pending, conflict?: string): WirePending {
  return { id: p.id, tool: p.tool, agent: p.agent, agentId: p.agentId, summary: p.summary, input: p.input, conflict, suggestions: p.suggestions, toolUseId: p.toolUseId, existingLines: existingLines(p), hunks: editHunks(p), decisionReason: p.decisionReason, mcpServer: p.mcpServer, description: p.description, dialog: p.dialog, since: p.since };
}

function wire(l: Lane): WireState {
  const { pending, queued, entries: _entries, agents, workflows, trace: _trace, paths: _paths, ...rest } = l.session.state;
  return {
    ...rest,
    entries: [], // sent separately as patches
    agents: agents.map((a) => ({ ...agentWire(a), prompt: preview(a.prompt) ?? '' })),
    workflows: workflows.map(runWire),
    ...l.meta,
    pending: pending ? { ...wirePending(pending, pendingConflict(l)), ...(queued?.length ? { queued: queued.map((q) => wirePending(q)) } : {}) } : undefined,
    recap: l.recap,
    trust: l.trust,
    conflicts: conflictsOf(l),
    trustNote: l.trustNote,
    statusLine: l.statusLine,
  };
}

/** 'claude-opus-5-5' -> 'Opus 5.5' (the display name Claude Code gives a status line). */
const modelName = (m?: string) => {
  const x = m?.match(/claude-([a-z]+)-(\d+)-(\d+)/i);
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}.${x[3]}` : m && m !== 'default' ? m[0].toUpperCase() + m.slice(1) : undefined;
};
const DEMO_STATUS = '\x1b[36mOpus 5.5\x1b[0m \x1b[90m|\x1b[0m ~\\dev\\acme-reach \x1b[90m|\x1b[0m \x1b[32mfeature/reach\x1b[0m\n\x1b[90mCTX\x1b[0m \x1b[38;2;150;87;190m38%\x1b[0m \x1b[90m|\x1b[0m \x1b[38;2;204;128;42m[████░░░░░░]\x1b[0m \x1b[38;2;204;128;42m42%\x1b[0m resets 9:40 PM \x1b[90m|\x1b[0m \x1b[90mWK\x1b[0m \x1b[38;2;62;132;200m61%\x1b[0m';

/** The lane's transcript file, found once per conversation id (a miss is looked for again after 15s: a new conversation's file appears with its first turn). */
export function transcriptPathOf(l: Lane, sessionId: string): string | undefined {
  const key = `${sessionId}|${l.meta.cwd}`;
  const c = l.transcript;
  if (c && c.key === key && (c.path || Date.now() - c.at < 15_000)) return c.path;
  l.transcript = { key, path: transcriptFile(sessionId, l.meta.cwd), at: Date.now() };
  return l.transcript.path;
}

/** Run the user's status line for a session on screen when what it reads changed (at most every 2s; again after 15s). */
function refreshStatusLine(l: Lane) {
  if (DEMO || SNAPSHOT) {
    if (!l.statusLine) l.statusLine = DEMO_STATUS;
    return;
  }
  // Cheap checks first: this runs on every stream delta, and nothing below may touch the disk more than every 2s.
  const now = Date.now();
  if (l.slRunning || now - (l.slAt ?? 0) < 2000 || !onScreen(l)) return;
  const cmd = statusCommand(claudeHome());
  if (!cmd) {
    if (l.statusLine) (l.statusLine = undefined), push();
    return;
  }
  const s = l.session.state;
  const input = {
    sessionId: s.sessionId,
    transcriptPath: s.sessionId ? transcriptPathOf(l, s.sessionId) : undefined,
    cwd: l.meta.cwd,
    model: s.model,
    modelName: modelName(s.model),
    version: s.version,
    mode: s.mode,
    ctxPct: s.ctxMax > 0 && s.ctxTokens > 0 ? Math.round((s.ctxTokens / s.ctxMax) * 100) : undefined,
    ctxMax: s.ctxMax || undefined,
    costUsd: s.costUsd,
    limits: l.procAccount && l.procAccount !== l.meta.accountId ? { ...limitsSeen[l.meta.accountId] } : { ...limitsSeen[l.meta.accountId], ...s.limits },
  };
  const key = JSON.stringify([cmd, input]);
  if (key === l.slKey && now - (l.slAt ?? 0) < 15_000) return;
  l.slKey = key;
  l.slAt = now;
  l.slRunning = true;
  void runStatusLine(cmd, input).then((out) => {
    l.slRunning = false;
    if (out !== undefined && out !== l.statusLine) {
      l.statusLine = out;
      push();
    }
  });
}

/** A cheap fingerprint of an entry's mutable parts; unchanged fingerprint = not re-sent. */
function sig(e: Entry): string {
  switch (e.kind) {
    case 'assistant':
      return `${e.id}|${e.text.length}|${e.streaming ? 1 : 0}|${e.thought?.length ?? 0}`;
    case 'tools': {
      let s = `${e.id}|`;
      for (const c of e.calls) s += `${c.status[0]}${c.result ? 'r' : ''}${c.rejected ? 'x' : ''}${c.progress ? `:${c.progress}` : ''}`;
      return s;
    }
    case 'perm':
      return `${e.id}|${e.state}|${e.note ? 1 : 0}`;
    case 'shell':
      return `${e.id}|${e.out.length}|${e.err.length}|${e.running ? 1 : 0}`;
    case 'info':
      // The compaction line's 'Earlier messages are saved in' moves to the newest one.
      return `${e.id}|${e.sub ?? ''}`;
    default:
      return `${e.id}`;
  }
}
/** Entry kinds whose fingerprint is only their id: the same object at the same index cannot have changed. */
const fixedSig = (e: Entry) => e.kind !== 'assistant' && e.kind !== 'tools' && e.kind !== 'perm' && e.kind !== 'shell' && e.kind !== 'info';
/**
 * What the window already has per lane: each entry's fingerprint and the object it was taken from. Kept for
 * the lanes on screen plus the last few shown (KEEP_SENT), so showing one again sends only what changed.
 */
type Sent = { sigs: string[]; refs: Entry[] };
let sent = new Map<string, Sent>();
function patch(l: Lane): EntriesPatch | undefined {
  const entries = l.session.state.entries;
  const had = sent.get(l.id);
  const items: [number, Entry][] = [];
  if (!had) {
    const s: Sent = { sigs: new Array<string>(entries.length), refs: entries.slice() };
    for (let i = 0; i < entries.length; i++) {
      s.sigs[i] = sig(entries[i]);
      items.push([i, entries[i]]);
    }
    sent.set(l.id, s);
    return { laneId: l.id, reset: true, len: entries.length, items };
  }
  const { sigs, refs } = had;
  const oldLen = sigs.length;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    // An id-only entry that is still the same object at the same index is unchanged: skip building its sig.
    if (i < oldLen && refs[i] === e && fixedSig(e)) continue;
    const x = sig(e);
    if (i >= oldLen || sigs[i] !== x) items.push([i, e]);
    sigs[i] = x;
    refs[i] = e;
  }
  if (entries.length < oldLen) {
    sigs.length = entries.length;
    refs.length = entries.length;
  }
  if (!items.length && oldLen === entries.length) return undefined;
  return { laneId: l.id, reset: false, len: entries.length, items };
}
/** The last 'state' JSON sent per lane (kept like sent). */
const lastWire = new Map<string, string>();
/** How many lanes off screen keep what the window has (sent / lastWire), most recently shown first. */
const KEEP_SENT = 6;
let recentShown: string[] = [];
/** Forget what the window has for lanes that closed or fell out of the recent list (their next show is a reset). */
function pruneSent(on: Lane[]) {
  const live = new Set(lanes.map((l) => l.id));
  const onIds = on.map((l) => l.id);
  recentShown = [...onIds, ...recentShown.filter((id) => !onIds.includes(id) && live.has(id))].slice(0, onIds.length + KEEP_SENT);
  const keep = new Set(recentShown);
  for (const id of [...sent.keys()]) if (!keep.has(id)) sent.delete(id);
  for (const id of [...lastWire.keys()]) if (!keep.has(id)) lastWire.delete(id);
  for (const id of [...summaries.keys()]) if (!live.has(id)) summaries.delete(id);
}

// Limits seen per account; kept after a lane closes so the numbers don't vanish.
export const limitsSeen: Record<string, State['limits']> = {};
/** The limits object each lane last contributed (the session replaces it on every rate_limit event). */
const laneLimits = new Map<string, State['limits']>();
let limitsKey = '';
/** The usage log's samples (usage.ts): an account's 5-hour and weekly % each time they move. */
export const sampleLimits = (acct: string) => {
  if (DEMO || SNAPSHOT) return;
  const m = limitsSeen[acct];
  addSample(acct, m?.five_hour?.pct, m?.seven_day?.pct, m?.five_hour?.resetsAt);
};
function lanesWire(): { lw: LanesWire; key: string } {
  // Only a lane's new rate_limit numbers count: merging unchanged ones every push would overwrite
  // the fresher values pollUsage() read since.
  for (const l of lanes) {
    const lim = l.session.state.limits;
    if (lim === laneLimits.get(l.id) || !Object.keys(lim).length) continue;
    laneLimits.set(l.id, lim);
    // The account the process really runs on: after a switch that waits for background tasks, the old one.
    const acct = l.procAccount ?? l.meta.accountId;
    limitsSeen[acct] = { ...limitsSeen[acct], ...lim };
    sampleLimits(acct);
  }
  // Saved with the lanes, so a restart shows the last known limits instead of nothing.
  const k = JSON.stringify(limitsSeen);
  if (k !== limitsKey) {
    if (limitsKey) save();
    limitsKey = k;
  }
  const acc = listAccounts();
  // Demo and screenshot runs show a second account, so the prompt strip's account cell and its colour appear.
  if (DEMO || SNAPSHOT) {
    acc.accounts = [...acc.accounts, { id: 'demo-ops', label: 'ops', color: '#ff7eb6' }];
    limitsSeen['demo-ops'] ??= { five_hour: { pct: 71, resetsAt: Math.floor(Date.now() / 1000) + 3700 } };
    acc.codex ??= { id: CODEX_ID, label: 'Codex', kind: 'codex', email: 'dev@example.com', plan: 'team', color: '#c9ef6b' };
    limitsSeen[CODEX_ID] ??= { five_hour: { pct: 22, resetsAt: Math.floor(Date.now() / 1000) + 9000 }, seven_day: { pct: 8, resetsAt: Math.floor(Date.now() / 1000) + 400_000 } };
    acc.agy ??= { id: AGY_ID, label: 'Antigravity', kind: 'antigravity', color: ANTIGRAVITY_GRADIENT };
    limitsSeen[AGY_ID] ??= { five_hour: { pct: 2, resetsAt: Math.floor(Date.now() / 1000) + 12_000 }, seven_day: { pct: 1, resetsAt: Math.floor(Date.now() / 1000) + 500_000 } };
  }
  const parts: string[] = [];
  const list = lanes.map((l) => {
    const s = summary(l);
    const json = JSON.stringify(s);
    let c = summaries.get(l.id);
    if (!c || c.json !== json) summaries.set(l.id, (c = { json, v: (c?.v ?? 0) + 1 }));
    s.v = c.v;
    parts.push(json);
    return s;
  });
  // Each repo the sessions work in: its GitHub owner is read once (the account per repo follows it).
  const repos = new Set<string>();
  for (const l of lanes) {
    const root = repoRootOf(l);
    if (!root) continue;
    const k = root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (repos.has(k)) continue;
    repos.add(k);
    if (!DEMO && !SNAPSHOT) void noteOwner(root);
  }
  const plan = switchPlan();
  const rest = { goals: goalsWire(), teamEvents: teamEvents(), github: DEMO || SNAPSHOT ? demoGithub([...repos]) : githubWire(), focused: focused()?.id ?? '', visible: shown().map((l) => l.id), limitsByAccount: limitsSeen, accounts: acc.accounts, codexAccount: acc.codex, agyAccount: acc.agy, defaultAccountId: acc.defaultId, switchOrder: plan.order, switchOff: plan.off, userProjects: userProjects(), railMode: railMode() };
  // Compared as text without stringifying the lanes a second time.
  return { lw: { lanes: list, ...rest }, key: `${parts.join('\n')}\n${JSON.stringify(rest)}` };
}
/** Each lane's last summary JSON (without v) and its version (LaneSummary.v), bumped only when the summary changed. */
const summaries = new Map<string, { json: string; v: number }>();

// Streaming emits many updates a second; send at most one frame's worth to the window.
let timer: NodeJS.Timeout | undefined;
let immediate: NodeJS.Immediate | undefined;
function flush() {
  if (timer) clearTimeout(timer);
  if (immediate) clearImmediate(immediate);
  timer = immediate = undefined;
  updateTitle();
  const on = shown();
  if (!on.length) return;
  pruneSent(on);
  conflictMemo = new Map();
  try {
    for (const l of on) {
      const p = patch(l);
      if (p) pushTo(win, 'entries', p);
      const w = wire(l);
      const key = JSON.stringify(w);
      if (key !== lastWire.get(l.id)) {
        lastWire.set(l.id, key);
        pushTo(win, 'state', w);
      }
    }
    const { lw, key } = lanesWire();
    if (key !== lastLanes) {
      lastLanes = key;
      pushTo(win, 'lanes', lw);
    }
  } finally {
    conflictMemo = undefined;
  }
}
let lastLanes = '';
/** A change from the session stream: batched to one flush per frame (33 ms). */
export function push() {
  if (!immediate) timer ??= setTimeout(flush, 33);
}
/** A change you made (focus, close, open, panes): flush on the next turn of the event loop, not after the frame timer. */
export function pushNow() {
  if (timer) clearTimeout(timer);
  timer = undefined;
  immediate ??= setImmediate(flush);
}

/** Something changed in a lane: track turn ends, project, name, alerts, persistence. */
function onLaneChange(l: Lane) {
  const s = l.session.state;
  refreshStatusLine(l);
  const looking = onScreen(l) && !!win?.isFocused();

  if (s.busy) {
    l.errored = false;
    for (const f of s.touched.slice(l.touchedSeen)) l.touchedAt.set(normPath(f), Date.now());
  }
  // touched alone misses a second edit of the same file.
  if (s.touched.length !== l.touchedSeen || s.lastEdit?.seq !== l.editSeen) dropChangeStats(l);
  l.editSeen = s.lastEdit?.seq;
  l.touchedSeen = s.touched.length;
  if (s.sessionId !== l.heldId) {
    // Let go of a conversation (/clear, /resume of another, a fork): not "live elsewhere" for a while.
    if (l.heldId && l.heldOwn) released.set(l.heldId, Date.now());
    l.heldId = s.sessionId;
  }
  l.heldOwn = !s.follow;
  if (l.session.resets !== l.resets) {
    l.resets = l.session.resets;
    save(); // a /clear, typed or from a menu: a restart must not bring the old conversation or its title back
  }
  if (s.pending?.id !== l.pendingId) {
    l.pendingId = s.pending?.id;
    l.waitingSince = s.pending ? Date.now() : undefined;
    if (s.pending) watchEvent(l, 'waiting', `ask:${s.pending.id}`);
  }
  // A turn started: a message another session typed in is no longer pending. Only on the start: a message queued behind
  // a running turn must stay pending when that turn ends (PENDING_TURN_MS covers a turn that never starts).
  if (s.busy && !l.wasBusy) (l.pendingTurn = undefined), (l.stopped = undefined), (l.goalSaid = undefined), raceTurnStarted(l);
  if (l.wasBusy && !s.busy) {
    l.finishedAt = Date.now();
    l.errored = !!s.turnError;
    // With Verify before done, a finished turn is news once its check is over (verifyAfterTurn).
    if (l.errored || !willVerify(l)) watchEvent(l, l.errored ? 'error' : 'done', `turn:${l.finishedAt}`);
    if (!looking) l.unseen = true;
    setRoot(l, inferRoot(l)); // also refreshes branch / dirty
    invalidateConversations(); // the /resume list and Details' count re-read their files
    dropChangeStats(l);
    if (!s.follow) void refineName(l);
    if (!s.follow) scheduleRecord(l);
    if (l.verify) void verifyAfterTurn(l);
    if (l.race) void raceTurnEnded(l);
    // The usage log (usage.ts): this turn's tokens and cost on the account its process really ran on.
    if (s.sessionId && !s.follow && !DEMO && !SNAPSHOT)
      addTurn({ at: Date.now(), sid: s.sessionId, name: laneName(l), root: repoRootOf(l) || l.meta.root, acct: l.procAccount ?? l.meta.accountId, tokens: Math.max(0, s.totalTokens - (l.usageTokSeen ?? 0)), cost: Math.max(0, s.costUsd - (l.costSeen ?? 0)) });
    l.usageTokSeen = s.totalTokens;
    l.costSeen = s.costUsd;
    save();
  } else if (s.busy) {
    l.handoff = undefined; // a turn runs again: the limit card goes
    l.usageTokSeen ??= s.totalTokens; // a resumed conversation's earlier tokens are not this app's turns
    if (l.recordTimer) clearTimeout(l.recordTimer);
    const root = inferRoot(l);
    if (root !== l.meta.root) setRoot(l, root);
  }
  l.wasBusy = s.busy;
  if (s.touched.length !== (l.claimSeen ?? 0)) warnClaims(l);

  const status = statusOf(l);
  if (status !== l.lastStatus) {
    if (!looking && !s.follow && (status === 'waiting' || status === 'done' || status === 'error')) alert(l, status);
    l.lastStatus = status;
  }
  push();
}

/**
 * After the second reply, a short title from Haiku (one tiny call on the lane's own account, not
 * saved as a session). Until then the lane uses its first prompt; a name you type always wins.
 */

/** conflictsOf results for the flush in progress (wire and the lanes summary both ask; nothing changes mid-flush). */
export let conflictMemo: Map<string, Conflict[]> | undefined;

/** What a waiting session asks, in plain words with its target ('Wants to run: npm test'). */
function askText(p: State['pending']): string {
  if (!p) return 'Needs you';
  const i = p.input ?? {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const file = basename(str(i.file_path) || str(i.notebook_path) || str(i.path));
  const one = (t: string) => t.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (p.tool === 'ExitPlanMode') return 'Plan ready for review';
  if (p.tool === 'AskUserQuestion') return 'Has a question';
  if (p.tool === 'Write') return file ? `Wants to write ${file}` : 'Wants to write a file';
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(p.tool)) return file ? `Wants to edit ${file}` : 'Wants to edit a file';
  if (/^(Bash|PowerShell)$/.test(p.tool) && str(i.command)) return `Wants to run: ${one(str(i.command))}`;
  if (p.tool === 'WebFetch' && str(i.url)) return `Wants to fetch ${one(str(i.url))}`;
  return `Wants to use ${mcpName(p.tool)}`;
}

/** Toasts only while the app isn't focused (inside it, the sidebar's rows and the tabs say it). Sound and
 *  taskbar flash only for what blocks you: needs you and errors; finished is silent. */
function alert(l: Lane, status: LaneStatus) {
  if (!win || win.isFocused()) return;
  if (status === 'waiting') return alertAsk(l);
  if (status === 'error') return toast(l, 'Stopped with an error', true);
  const g = goalAround(l);
  const lead = !!g && goalOf(l) === g;
  const says = () => doneToast({ goal: g?.status, lead, teamBusy: lead && teamBusy(l), saidThisTurn: !!l.goalSaid });
  if (says() === 'toast') return toast(l, 'Finished', false);
  // An update may be about to wake it: only a goal that stays still is news.
  if (says() === 'stalled') setTimeout(() => lanes.includes(l) && says() === 'stalled' && alertGoal(l, 'stalled', g!.objective), 5000).unref();
}
/** A permission box you may be about to answer is told only once it stood a while; a question or a plan at once. */
function alertAsk(l: Lane) {
  const p = l.session.state.pending;
  if (p && (p.tool === 'AskUserQuestion' || p.tool === 'ExitPlanMode')) return toast(l, askText(p), true);
  if (l.stallTimer) clearTimeout(l.stallTimer);
  const look = (id?: number) => {
    l.stallTimer = setTimeout(() => {
      l.stallTimer = undefined;
      const now = l.session.state.pending;
      if (!lanes.includes(l) || !now || !win || win.isDestroyed() || win.isFocused()) return;
      // The next box behind the one that was answered gets its own time.
      if (now.id !== id) return look(now.id);
      toast(l, askText(now), true);
    }, STALL_MS);
    l.stallTimer.unref();
  };
  look(p?.id);
}
/** A goal needs you, or is done: always told while the window is away. */
export function alertGoal(lead: Lane, kind: 'ready' | 'plan' | 'escalated' | 'stalled', body: string) {
  if (DEMO || SNAPSHOT || !win || win.isDestroyed() || win.isFocused()) return;
  const words = { ready: 'Goal ready for review', plan: 'Plan ready to approve', escalated: 'Needs your call', stalled: 'Goal stopped before it was done' }[kind];
  toast(lead, `${words}: ${body.replace(/\s+/g, ' ').slice(0, 180)}`, kind !== 'ready');
}
/** A Windows notification for a session; loud: with a sound and the taskbar flashing. */
function toast(l: Lane, body: string, loud: boolean) {
  if (!win) return;
  if (loud) win.flashFrame(true);
  if (!Notification.isSupported()) return;
  const n = new Notification({ title: laneName(l), body, silent: !loud });
  // The window decides where it opens: while split, in the other pane (your pane stays put).
  n.on('click', () => {
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
      if (!win.webContents.isDestroyed()) pushTo(win, 'jump', l.id);
      else focusLane(l.id);
    } else focusLane(l.id);
  });
  n.show();
}

export function addLane(
  cwd: string,
  opts: {
    sessionId?: string;
    plan?: ResumePlan;
    name?: string;
    autoName?: string;
    inheritedTitle?: string;
    focus?: boolean;
    accountId?: string;
    seed?: string;
    color?: string;
    later?: LaterItem[];
    at?: number;
    /** How to open sessionId when another process may still be writing it (see followFor). */
    follow?: FollowMode;
    /** The project a restored C:\Dev session was in (Saved root). */
    root?: string;
    /** The briefing its conversation started with (Saved brief). */
    brief?: { sid?: string; text?: string };
    /** Run on Codex (src/core/codexEngine.ts) or Antigravity (src/core/acpEngine.ts) instead of Claude Code. */
    engine?: OtherEngine;
    /** Its project (userprojects.ts). Left out: the project holding cwd, if any (a new session only). */
    projectId?: string;
    pinned?: boolean;
    /** The session that started it (spawn_agent): it becomes that session's worker. */
    orchestratorId?: string;
    /** It is a worker whose orchestrator is linked later (a restart): no spawn_agent for it either. */
    worker?: boolean;
    /** The conversation it continues (Continue on...): your note on that one comes along. */
    noteFrom?: string;
    continues?: string;
    /** sessionId could not be read. */
    onLoadError?: () => void;
  } = {},
): Lane {
  const id = `l${nextLane++}`;
  // The engine follows the account: the Codex and Antigravity logins run their agents (Queue, workers, hand-offs,
  // schedules and the rest pass only an account id).
  const engine = opts.engine ?? (opts.accountId ? engineFor(opts.accountId) : undefined);
  const codex = engine === 'codex';
  const agy = engine === 'antigravity';
  const accountId = codex ? 'codex' : agy ? AGY_ID : opts.accountId && accountExists(opts.accountId) ? opts.accountId : defaultAccountId();
  const sessionOpts: ConstructorParameters<typeof Session>[1] = {
    // As in the terminal: project hooks matter, and a title hook names the session (ADR 0041).
    hooks: true,
    worker: opts.worker || !!opts.orchestratorId,
    env: { QUILL_LANE: id, ...accountEnv(accountId), ...githubEnv(projectHome(cwd) ?? cwd) },
    secrets: () => secretsFor(id),
    noClaude: noClaude(),
    onProcess: (pid) => {
      l.pid = pid;
      // The env (and so the account) this process started with: meta.accountId and the env change together.
      l.procAccount = l.meta.accountId;
      writePids();
      void scanPorts();
    },
    // dev_server: the app runs the session's dev servers (src/main/devservers.ts).
    onServer: (a) => serverTool(id, a),
    // ask_session: a side question to another open session (@session).
    onAsk: (a) => askSession(l, a.session, a.question),
    // sessions: who else works in this project now (docs/systems/projects.md).
    onSessions: async () => ({ ok: true, text: siblingsText(l, true) || 'No other session is open in this project.' }),
    // recall, code_map, claim_files, run_check, orchestration: project sessions only (the tool answers that otherwise).
    onProject: (a) => projectTool(l, a),
    // Each prompt in a project gets the code map lines that match it (added for Claude, not shown in the prompt).
    promptContext: (prompt) => mapContext(l, prompt),
    // A new Claude process starts briefed with the project (its check, known failures, siblings, map).
    // Deliberate: the same briefing on every restart of a conversation (an account switch, a model change, the app
    // restarting). It sits at the top of the prompt, so a new one made the whole conversation be read again in full.
    // Later changes reach the session beside its next prompt instead (map lines).
    systemAppend: () => {
      const sid = l.session.state.sessionId;
      const f = l.frozenBrief;
      if (f && (!f.sid || !sid || f.sid === sid)) {
        if (sid) f.sid = sid;
        return f.text;
      }
      const root = repoRootOf(l);
      const text = [root ? projectBriefing(l, root) : '', RENDERER_NOTE].filter(Boolean).join('\n\n');
      l.frozenBrief = { sid, text };
      save();
      return text;
    },
    // A usage limit: move to the next account in your order and continue (Settings > Accounts).
    onLimit: () => onLimitHit(l),
  };
  // A Codex session gets the same briefing, code map lines and the app's tools (served to it over a localhost MCP
  // bridge, src/core/mcpBridge.ts); Claude Code's hooks have no Codex counterpart here.
  const o = sessionOpts;
  const other = {
    noClaude: noClaude(),
    // File checkpoints (src/core/checkpoints.ts): a shadow git store per folder, outside it. Never in demo runs.
    checkpoints: DEMO || SNAPSHOT ? undefined : { store: join(app.getPath('userData'), 'checkpoints', createHash('sha1').update(cwd.toLowerCase()).digest('hex').slice(0, 16)), exec: execOff },
    systemAppend: o.systemAppend,
    promptContext: o.promptContext,
    secrets: sessionOpts.secrets,
    playbooks: DEMO || SNAPSHOT ? undefined : () => playbooksFor(cwd),
    planReview: true,
    onProcess: o.onProcess,
    onLimit: o.onLimit,
    limitReset: () => planReset(limitsSeen[accountId]),
    tools: (onShow: Parameters<typeof walkServer>[1]) => walkServer(cwd, onShow, o.onServer, o.onAsk, o.onSessions, o.onProject, o.worker),
  };
  const session: Engine = codex ? new CodexEngine(cwd, other) : agy ? new AcpEngine(cwd, { ...other, mode: acpInitialMode(settingsMode(cwd)) }) : new Session(cwd, sessionOpts);
  const l: Lane = {
    id,
    session,
    wrapup: new Wrapup(session, pushNow),
    projectId: 'projectId' in opts ? opts.projectId : projectForFolder(cwd),
    meta: { laneId: '', cwd, root: cwd, home: app.getPath('home'), dirty: false, hasMemory: false, accountId, accountLabel: accountLabel(accountId), seed: opts.seed ?? Math.random().toString(36).slice(2, 10) },
    name: opts.name,
    color: opts.color,
    pinned: opts.pinned || undefined,
    savedRoot: opts.root,
    frozenBrief: opts.brief,
    later: opts.later ?? [],
    unseen: false,
    lastStatus: 'idle',
    wasBusy: false,
    resets: session.resets,
    unsub: () => {},
    ports: [],
    trust: [],
    autoName: opts.autoName,
    orchestratorId: opts.orchestratorId,
    noteFrom: opts.noteFrom,
    continues: opts.continues,
    errored: false,
    touchedAt: new Map(),
    touchedSeen: 0,
  };
  l.meta.laneId = l.id;
  session.state.inheritedTitle = opts.inheritedTitle;
  setRoot(l, cwd);
  void scanTrust(l);
  if (!opts.sessionId && !opts.plan) void checkTrust(l);
  l.unsub = session.subscribe(() => onLaneChange(l));
  lanes.push(l);
  const from = opts.plan?.sessionId ?? opts.sessionId;
  if (from) {
    const follow = codex || agy || opts.plan || !opts.follow ? undefined : followFor(l, from, opts.follow);
    void session.load(from, undefined, opts.plan ? { ...opts.plan, detached: !opts.sessionId } : undefined, follow, opts.inheritedTitle).then(() => {
      setRoot(l, inferRoot(l));
      pushNow();
    }, () => opts.onLoadError?.());
  }
  if (opts.at !== undefined && opts.at < lanes.length - 1) lanes.splice(opts.at, 0, lanes.pop()!);
  if (opts.focus !== false) focusLane(l.id);
  save();
  return l;
}

/**
 * Live follow: open a saved conversation read-only and follow it when another Claude Code process is still
 * writing it. 'pick' (resume picker, start screen, Details, /resume): written in the last couple of minutes
 * and not held by one of this app's sessions. 'restore' (app start): it was followed when the app closed,
 * or the terminal wrote it in the last couple of minutes (this app's own last writes don't count).
 */
type FollowMode = 'pick' | 'restore' | 'restore-followed';
// Async file calls only: Session.load takes the promise and shows its loading state before it settles.
async function followFor(l: Lane, sessionId: string, mode: FollowMode): Promise<FollowSource | undefined> {
  if (DEMO || SNAPSHOT) return undefined;
  if (lanes.some((o) => o !== l && o.session.state.sessionId === sessionId)) return undefined; // never follow ourselves
  if (mode === 'restore-followed') return (await liveElsewhere(sessionId, l.meta.cwd, Infinity))?.source;
  // One of this app's own sessions let go of it just now: its recent writes are ours, not another process's.
  const gone = released.get(sessionId);
  const ours = gone !== undefined && Date.now() - gone < LIVE_MS;
  // A live terminal process holding it is the surest sign.
  if (await heldByTerminal(sessionId)) return 'terminal';
  if (ours) return undefined;
  const live = await liveElsewhere(sessionId, l.meta.cwd);
  // Only the terminal counts: an SDK writer is this app (its sessions are ruled out above).
  return live?.source === 'terminal' ? 'terminal' : undefined;
}
/** Conversations this app's sessions stopped writing (closed, cleared, switched away), and when. */
const released = new Map<string, number>();

/** Put these sessions on screen as panes (a race's two), as the window's own setPanes would. */
export const showPanes = (ids: string[]) => void (visible = ids.slice(0, 4));

export function focusLane(id: string) {
  const l = lanes.find((x) => x.id === id);
  if (!l) return;
  const wasShown = onScreen(l);
  const prev = lanes.find((x) => x.id === focusedId);
  if (prev && focusedId !== id && !onScreen(prev)) markSeen(prev);
  if (focusedId !== id && !wasShown) l.recap = recapOf(l);
  if (wasShown) markSeen(l);
  focusedId = id;
  l.unseen = false;
  l.lastStatus = statusOf(l);
  pushNow();
  // After the click's frame has gone out; a root read in the last 3 s is fresh enough.
  setTimeout(() => lanes.includes(l) && void refreshGit(l, 3000), 300);
}

/** An engine other than Claude Code: Codex or Antigravity. */
type OtherEngine = 'codex' | 'antigravity';
/** The engine a lane runs on, undefined for Claude Code. */
export const engineOf = (l: Lane): OtherEngine | undefined => (l.session.kind === 'claude' ? undefined : l.session.kind);
/** The engine an account id in the picker stands for (the Codex and Antigravity logins), undefined for a Claude account. */
export const engineFor = (accountId: string): OtherEngine | undefined => (accountId === CODEX_ID ? 'codex' : accountId === AGY_ID ? 'antigravity' : undefined);

/** The prompt's account picker crossing engines (Claude account <-> the Codex login, 2026-12-17). An engine cannot be
 *  swapped under a conversation, so a blank session is replaced in place (same spot, name, colour, folder) by one on
 *  the other engine; a session with a conversation keeps it, and a new session on the other engine opens beside it. */
function switchEngine(l: Lane, accountId: string) {
  const to = engineFor(accountId);
  const st = l.session.state;
  const blank = !st.entries.length && !st.sessionId && !st.loading && !st.busy;
  const opts = { ...(to ? { engine: to } : { accountId }), root: l.savedRoot, color: l.color, projectId: l.projectId, pinned: l.pinned };
  // With a conversation: Continue on... carries it to the other agent in a new session beside this one.
  if (!blank) return void continueOn(l, accountId);
  const at = lanes.indexOf(l);
  const n = addLane(l.meta.cwd, { ...opts, at, name: l.name, autoName: l.autoName, inheritedTitle: l.session.state.inheritedTitle });
  Object.assign(n, { orchestratorId: l.orchestratorId, peers: l.peers, role: l.role, teamNote: l.teamNote, allowOrchestration: l.allowOrchestration, watches: l.watches, peerHops: l.peerHops } satisfies Partial<Lane>);
  // The mode you were in, as near as the other agent has it.
  if (n.session.state.mode !== st.mode) n.session.setPermissionMode(to === 'antigravity' ? acpInitialMode(st.mode) : st.mode);
  moveLinks(l.id, n);
  closeLane(l.id, { remember: false });
  focusLane(n.id);
}

export function setLaneAccount(laneId: string, accountId: string) {
  const l = lanes.find((x) => x.id === laneId);
  if (!l) return;
  const from = engineOf(l);
  const to = engineFor(accountId);
  if (from !== to && (to || accountExists(accountId))) return switchEngine(l, accountId);
  if (!accountExists(accountId) || from) return;
  const was = l.procAccount ?? l.meta.accountId;
  const waiting = l.session.runningInBackground();
  // Deliberate: the process is not restarted under running background work (it would kill it), so say plainly that
  // the session stays on the old account until then; before 2026-12-08 its usage was filed under the new one.
  if (waiting && was !== accountId)
    l.session.note(
      `Still on ${accountLabel(was)}: the switch to ${accountLabel(accountId)} happens once ${waiting} background task${waiting === 1 ? '' : 's'} finish${waiting === 1 ? 'es' : ''}. Stop ${waiting === 1 ? 'it' : 'them'} to switch now.`,
    );
  if (l.meta.accountId !== accountId) l.wrapup.reset('The account changed, so the wrap-up stopped: the conversation was not compacted.');
  l.meta.accountId = accountId;
  l.meta.accountLabel = accountLabel(accountId);
  accountSeen.delete(l.id);
  laneLimits.set(l.id, l.session.state.limits); // the old account's numbers stay with the old account
  l.session.setEnv(laneEnv(l));
  save();
  push();
}

/** The last closed session, so 'Closed X · Undo' can bring it back in its old place. */
let lastClosed: { at: number; cwd: string; sessionId?: string; plan?: ResumePlan; name?: string; autoName?: string; inheritedTitle?: string; accountId: string; seed: string; color?: string; pinned?: boolean; links: { id: string } & Pick<Lane, 'orchestratorId' | 'peers' | 'role' | 'teamNote' | 'allowOrchestration'> } | undefined;
export function closeLane(id: string, opts: { remember?: boolean } = {}) {
  const i = lanes.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [l] = lanes.splice(i, 1);
  l.wrapup.reset(); // before dispose(), 50 ms on: a note that ends in between is not compacted
  killSessionTerminals(l.id);
  const sid = l.session.state.sessionId;
  if (sid && !l.session.state.follow) released.set(sid, Date.now());
  keepClosed(sid, { name: l.name, autoName: l.autoName, engine: engineOf(l) });
  if (opts.remember !== false) lastClosed = { at: i, cwd: l.meta.cwd, sessionId: l.session.state.sessionId, plan: l.session.pendingPlan(), name: l.name, autoName: l.autoName, inheritedTitle: l.session.state.inheritedTitle, accountId: l.meta.accountId, seed: l.meta.seed, color: l.color, pinned: l.pinned, links: { id: l.id, orchestratorId: l.orchestratorId, peers: l.peers, role: l.role, teamNote: l.teamNote, allowOrchestration: l.allowOrchestration } };
  l.unsub();
  moveLinks(l.id);
  accountSeen.delete(l.id);
  laneLimits.delete(l.id);
  // Its second opinion (if one runs) has no note left to show in: stop it and its process.
  cancelOpinion(l.id);
  // Ending the process (interrupt, taskkill of its shells) waits until the window has the new list.
  setTimeout(() => l.session.dispose(), 50);
  stopLaneServers(l.id);
  dropGrants(l.id);
  dropIfUntouched(l);
  writePids();
  if (!lanes.length) addLane(DEV);
  else if (focusedId === id) focusLane(visible.find((x) => x !== id && lanes.some((y) => y.id === x)) ?? lanes[Math.min(i, lanes.length - 1)].id);
  save();
  pushNow();
  pastChanged({ closedLane: id, others: !!engineOf(l) });
}

// Sessions on screen or active in the last 2 minutes get their branch / dirty dot every 15 s; the rest every
// minute (nothing of theirs changes unless you work in that folder outside the app).
let slowTick = 0;
setInterval(() => {
  void scanPorts();
  const everyone = ++slowTick % 4 === 0;
  void refreshGit(undefined, 10_000, (l) => everyone || onScreen(l) || l.session.state.busy || Date.now() - (l.finishedAt ?? 0) < 120_000);
  for (const l of lanes) refreshStatusLine(l);
}, 15_000).unref();

// ---------------------------------------------------------------- persistence

const store = () => join(app.getPath('userData'), 'lanes.json');
type Saved = { lanes: { cwd: string; sessionId?: string; plan?: ResumePlan; name?: string; autoName?: string; inheritedTitle?: string; accountId?: string; seed?: string; color?: string; follow?: boolean; later?: LaterItem[]; root?: string; brief?: { sid?: string; text?: string }; engine?: OtherEngine; projectId?: string; pinned?: boolean; savedId?: string; orchestratorId?: string; peers?: string[]; role?: string; allowOrchestration?: boolean; teamNote?: string }[]; focused: number; limits?: Record<string, State['limits']> };
const savedNow = (): string => {
  const data: Saved = {
    lanes: lanes.map((l) => ({ cwd: l.meta.cwd, sessionId: l.session.state.sessionId, plan: l.session.pendingPlan(), name: l.name, autoName: l.autoName, inheritedTitle: l.session.state.inheritedTitle, accountId: l.meta.accountId, seed: l.meta.seed, color: l.color, follow: l.session.state.follow ? true : undefined, later: l.later.length ? l.later : undefined, root: l.meta.root !== l.meta.cwd ? l.meta.root : undefined, brief: l.frozenBrief, engine: engineOf(l), projectId: l.projectId, pinned: l.pinned, savedId: l.id, orchestratorId: l.orchestratorId, peers: l.peers, role: l.role, allowOrchestration: l.allowOrchestration, teamNote: l.teamNote })),
    focused: Math.max(0, lanes.findIndex((l) => l.id === focusedId)),
    limits: limitsSeen,
  };
  return JSON.stringify(data, null, 2);
};
const lanesWriter = laterWriter(store, savedNow, 300);
/** Persist the lanes 300 ms after the last change, off the main thread (laterWriter). */
export function save() {
  if (SNAPSHOT || DEMO) return; // screenshots and demo runs must never overwrite your real lanes
  lanesWriter.schedule();
}
function restore(): Saved | undefined {
  try {
    return JSON.parse(readFileSync(store(), 'utf8')) as Saved;
  } catch {
    return undefined;
  }
}

function argDir(): string | undefined {
  // argv is [electron, appPath, ...user args] unpackaged, [exe, ...user args] packaged.
  const args = process.argv.slice(app.isPackaged ? 1 : 2);
  const a = args.find((x) => !x.startsWith('-') && isDir(x));
  return a ? resolve(a) : process.env.QUILL_CWD ? resolve(process.env.QUILL_CWD) : undefined;
}

// ---------------------------------------------------------------- IPC (acts on the focused lane)

export const cur = () => focused().session;
/** The focused session (its lane). */
export const focusedLane = () => focused();
on('ready', () => {
  for (const stop of fileWatches.values()) stop(); // a reloaded window re-watches what it opens
  fileWatches.clear();
  sent = new Map(); // a (re)loaded window needs every transcript again
  lastWire.clear();
  recentShown = [];
  lastLanes = '';
  flush();
});
on('send', (laneId: string, text: string, queue?: boolean, images?: PromptImage[]) => {
  const l = byId(laneId);
  if (!l) return;
  // Your own prompt starts a fresh Verify before done budget.
  if (l.verify) l.verify.tries = 0;
  // And gives watches and peers theirs back.
  goalAnswered(l, text);
  humanPrompt(l);
  void l.session.send(text, { queue, images });
});
/** Compact, from any of its keys: a handoff note, then the compaction around it (ADR 0049). */
on('wrapup', (laneId: string) => {
  const l = byId(laneId);
  const bare = !!l && completionWatched(l);
  if (!l?.wrapup.allowed || (bare && (l.session.state.busy || l.session.state.pending))) return;
  // A prompt of yours, as in 'send', but no answer to a goal's question.
  if (l.verify) l.verify.tries = 0;
  humanPrompt(l);
  if (bare) void l.session.send('/compact');
  else l.wrapup.press();
});
on('wrapupCancel', (laneId: string) => byId(laneId)?.wrapup.cancel());
on('setVerify', (laneId: string, on: boolean) => {
  const l = byId(laneId);
  if (!l) return;
  l.verify = on ? { tries: 0, seen: l.session.state.touched.length } : undefined;
  push();
});
/** The prompt while an agent's view is open: a message for that agent (Session.messageAgent). */
on('messageAgent', (laneId: string, agentId: string, text: string, images?: PromptImage[]) => {
  if (typeof agentId === 'string' && typeof text === 'string') byId(laneId)?.session.messageAgent(agentId, text, Array.isArray(images) ? images : []);
});
/** '!' mode: run a command yourself in the session folder. */
on('shell', (laneId: string, cmd: string) => byId(laneId)?.session.shell(cmd));

on('reopenLane', () => {
  const c = lastClosed;
  lastClosed = undefined;
  if (!c || !isDir(c.cwd)) return;
  const { id, ...links } = c.links;
  const back = addLane(c.cwd, { sessionId: c.sessionId, plan: c.plan, name: c.name, autoName: c.autoName, inheritedTitle: c.inheritedTitle, accountId: c.accountId, seed: c.seed, color: c.color, pinned: c.pinned, at: c.at, follow: 'pick', worker: !!links.orchestratorId });
  Object.assign(back, links);
  moveLinks(id, back);
});
/** Open a flagged instruction file (only files the hidden-text scan reported) in its default app. */
on('openTrustFile', (laneId: string, file: string) => {
  const l = byId(laneId);
  if (l?.trust.some((t) => t.file === file)) void shell.openPath(file);
});
on('focusLane', (id: string) => focusLane(id));
/** Which lanes are on screen as panes (renderer layout): up to four, as `MAX_PANES` in the renderer (ADR 0005 amendment). */
on('setPanes', (ids: string[], screen?: boolean) => {
  visible = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string').slice(0, 4) : [];
  panesOnScreen = screen !== false;
  if (panesOnScreen) for (const l of shown()) if (l.unseen && win?.isFocused()) {
    l.unseen = false;
    l.lastStatus = statusOf(l);
  }
  pushNow();
  // After the frame: the status line spawns a shell, tens of ms of main-process time the switch need not wait on.
  setTimeout(() => {
    for (const l of shown()) refreshStatusLine(l);
  }, 150);
});
on('closeLane', (id: string) => closeLane(id));

// ---- Settings > Words: the working line's and turn line's word lists (src/core/words.ts), in words.json.
const wordsFile = () => join(app.getPath('userData'), 'words.json');
let words: Words = (() => {
  try {
    return cleanWords(JSON.parse(readFileSync(wordsFile(), 'utf8')));
  } catch {
    return DEFAULT_WORDS;
  }
})();
handle('getWords', (): Words => words);
handle('setWords', (w: unknown): Words => {
  words = cleanWords(w);
  if (!SNAPSHOT && !DEMO) writeFileSync(wordsFile(), JSON.stringify(words, null, 2));
  pushTo(win, 'words', words);
  return words;
});

// ---- prompt history: Claude Code's own ~/.claude/history.jsonl (read only, appended part only: conversations.ts)
export const claudeHome = () => process.env.CLAUDE_CONFIG_DIR ?? join(app.getPath('home'), '.claude');
export const projectsDir = () => join(claudeHome(), 'projects');
handle('promptHistory', (laneId?: string): Promise<{ text: string; at: number }[]> => promptHistory(claudeHome(), laneOr(laneId).meta.cwd));

// A Windows child outlives its parent: stop running reviews (their codex processes) when the app quits.
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  killAllTerminals();
  killSetupTokenPty();
  killGhLoginPty();
  cancelOpinion();
  closeCouncil();
  closeAllCodex();
});
handle('cancelAutoContinue', (laneId: string) => byId(laneId)?.session.cancelAutoContinue() ?? false);
// Returns at once: the load shows itself through State.loading and the wire (docs/systems/follow.md). True when
// this session started loading it (the window then keeps its 'Resuming' line until the transcript is in).
handle('loadSession', (laneId: string, id: string, when?: number): boolean => {
  const l = byId(laneId);
  if (!l) return false;
  // Already open in another session: go there instead of opening it twice (two writers on one file).
  const open = lanes.find((o) => o !== l && o.session.state.sessionId === id);
  if (open) {
    focusLane(open.id);
    return false;
  }
  void l.session
    .load(id, when, undefined, followFor(l, id, 'pick'))
    .then(
      () => {
        setRoot(l, inferRoot(l));
        save();
        pushNow();
      },
      () => {},
    );
  // load() says it is loading before its first await; a busy session refuses without a word.
  return l.session.state.loading?.sessionId === id;
});
/** "open" in FILES: a new lane in the chosen folder (the current lane keeps running). */
handle('pickFolder', async () => {
  if (!win) return;
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: focused().meta.root });
  if (!r.canceled && r.filePaths[0]) addLane(r.filePaths[0]);
});

// ---------------------------------------------------------------- headless snapshot

/**
 * QUILL_SNAPSHOT=<png> [QUILL_PROMPT=...]: render off-screen (no window appears), optionally run
 * one prompt with permission prompts auto-denied, save the last painted frame, quit.
 */
export const SNAPSHOT = process.env.QUILL_SNAPSHOT;
let lastFrame: Electron.NativeImage | undefined;
/** QUILL_SNAP_SIZE=1100x700 (demo and snapshot runs only): the window's size, else undefined. */
function snapSize() {
  const m = SNAPSHOT || process.env.QUILL_DEMO ? /^(\d{3,4})x(\d{3,4})$/.exec(process.env.QUILL_SNAP_SIZE ?? '') : null;
  return m && { width: Number(m[1]), height: Number(m[2]) };
}

async function snapshot(out: string) {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  setTimeout(() => app.exit(1), 240_000).unref();
  await wait(Number(process.env.QUILL_SNAP_WAIT) || 2500); // QUILL_SNAP_WAIT: longer for screens that load slowly (the Map tab)
  const prompt = process.env.QUILL_PROMPT;
  if (prompt) {
    const s = cur();
    s.subscribe(() => s.state.pending?.answer('deny'));
    setTimeout(() => s.interrupt(), 180_000).unref();
    await s.send(prompt);
    await wait(1000);
  }
  // Force a full repaint, then save the frame it produces (capturePage is blank for offscreen windows).
  win!.webContents.invalidate();
  await wait(600);
  if (lastFrame) writeFileSync(out, lastFrame.toPNG());
  app.exit(0);
}

// ---------------------------------------------------------------- demo (screenshots only, no Claude calls)

export const DEMO = !!process.env.QUILL_DEMO;
/**
 * Demo and snapshot runs never start a Claude process (Session's noClaude): a session opened by /resume or
 * any other path stays display-only. The one exception is QUILL_PROMPT, which asks a snapshot run for a real prompt.
 */
export const noClaude = (): string | undefined => (DEMO ? 'Demo run' : SNAPSHOT && !process.env.QUILL_PROMPT ? 'Snapshot run' : undefined);

// ---------------------------------------------------------------- window

// Follows the app name, so a rename gets a fresh toast identity (Windows caches the sender name per id).
const APP_ID = `local.${APP_NAME.replace(/[^A-Za-z0-9]/g, '')}`;
const ICON = join(here, '../../build/icon.ico');

/**
 * A Start menu shortcut carrying the app id: Windows only shows toasts from an uninstalled app
 * when a shortcut with a matching AppUserModelID exists, and it makes the app launchable from Start.
 * Once the current one exists, older shortcuts that launch this same app (Quill.lnk and Sessions.lnk, or one
 * from before a rename) are deleted so Start shows one entry.
 */
function ensureShortcut() {
  if (process.platform !== 'win32') return;
  const dir = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const name = `${APP_NAME}.lnk`;
  const link = join(dir, name);
  const want = { target: process.execPath, args: `"${app.getAppPath()}"`, cwd: DEV, icon: ICON, iconIndex: 0, appUserModelId: APP_ID, description: APP_NAME };
  try {
    const have = existsSync(link) ? shell.readShortcutLink(link) : undefined;
    if (!have || have.target !== want.target || have.args !== want.args || have.appUserModelId !== APP_ID || have.description !== want.description) {
      if (!shell.writeShortcutLink(link, have ? 'replace' : 'create', want)) return; // keep the old one until the new one exists
    }
  } catch {
    return; /* not fatal: toasts may just not show */
  }
  let files: string[] = [];
  try {
    files = readdirSync(dir);
  } catch {
    /* nothing to tidy */
  }
  for (const f of files) {
    const lower = f.toLowerCase();
    if (!lower.endsWith('.lnk') || lower === name.toLowerCase()) continue;
    try {
      const o = shell.readShortcutLink(join(dir, f));
      if (lower === 'quill.lnk' || lower === 'sessions.lnk' || (o.target === want.target && o.args === want.args)) rmSync(join(dir, f), { force: true });
    } catch {
      /* not a readable shortcut: leave it */
    }
  }
}

// Claude's task list (TaskCreate / TaskUpdate, the Details panel's DfTasks): Claude Code turns those tools on by
// itself only in its interactive terminal; run from the SDK, current models get them only with this set (claude.exe
// 2.1.x, mX()). Every session's Claude process inherits it, as the terminal would have them.
process.env.CLAUDE_CODE_ENABLE_TODO_TOOLS ??= '1';

app.setAppUserModelId(APP_ID);

app.whenReady().then(() => {
  if (!DEMO && !SNAPSHOT) void loadGithub(() => push());
  loadRecords(join(app.getPath('userData'), 'record.json'), !DEMO && !SNAPSHOT);
  loadUsage(join(app.getPath('userData'), 'usage.json'), !DEMO && !SNAPSHOT);
  loadHealth(join(app.getPath('userData'), 'health.json'), !DEMO && !SNAPSHOT);
  if (!SNAPSHOT && !DEMO) ensureShortcut(); // demo / snapshot runs never touch the user's Start menu
  loadAccounts(() => {
    for (const l of lanes) l.meta.accountLabel = accountLabel(l.meta.accountId);
    push();
  }, DEMO || !!SNAPSHOT);
  if (!SNAPSHOT && !DEMO) {
    // A `/login` to another account in any terminal: the default-login sessions pick it up from
    // their next message (a fresh Claude process), and the limits shown are the new account's.
    watchDefaultLogin(() => {
      for (const l of lanes) {
        l.meta.accountLabel = accountLabel(l.meta.accountId);
        if (l.meta.accountId !== 'default') continue;
        accountSeen.delete(l.id);
        laneLimits.set(l.id, l.session.state.limits);
        l.session.setEnv({ QUILL_LANE: l.id, ...accountEnv('default') });
      }
      delete limitsSeen.default;
      push();
      void pollUsage();
    });
    watchCodex(
      (u) => (setCodexLimits(u), push()),
      () => push(),
    );
    void pollUsage();
    setInterval(() => void pollUsage(), USAGE_EVERY);
  }
  initServers({
    secrets: secretsFor,
    listening: async () => new Set((await listeners()).keys()),
    laneName: (id) => {
      const l = byId(id);
      return l ? laneName(l) : APP_NAME;
    },
    changed: () => {
      push();
      writePids();
    },
    demo: !!(SNAPSHOT || DEMO),
  });
  // No application menu: its hidden accelerators (Ctrl W close, Ctrl R reload, Ctrl +/- zoom) would
  // close every session or throw away drafts. Dev keeps reload and devtools below.
  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    ...(snapSize() ?? { width: 1600, height: 1000 }),
    minWidth: 900,
    minHeight: 600,
    // Arctic Slate glass: see-through acrylic like his Windows Terminal (the page tints it).
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#C2C2C2', height: 32 },
    title: APP_NAME,
    icon: ICON,
    autoHideMenuBar: true,
    show: !SNAPSHOT,
    webPreferences: {
      preload: join(here, '../preload/index.mjs'),
      sandbox: false,
      contextIsolation: true,
      offscreen: !!SNAPSHOT,
      backgroundThrottling: !SNAPSHOT, // a hidden screenshot window must keep painting
    },
  });
  const snap = snapSize();
  if (snap) {
    // Windows clamps a new window to the display; its own maximum, then a resize, lifts that.
    win.setMaximumSize(snap.width, snap.height);
    win.setSize(snap.width, snap.height);
  }
  if (process.env.ELECTRON_RENDERER_URL) {
    win.webContents.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown') return;
      const k = input.key.toLowerCase();
      if (k === 'f5' || (input.control && !input.shift && k === 'r')) {
        e.preventDefault();
        win?.webContents.reload();
      } else if (k === 'f12') {
        e.preventDefault();
        win?.webContents.toggleDevTools();
      }
    });
  }
  // Closing the window asks the page first (unsaved edits in the preview editor get an in-app Save all /
  // Discard / Cancel). A page that doesn't answer (crashed, hung) can't keep the window open.
  let closeOk = !!SNAPSHOT;
  win.on('close', (e) => {
    if (closeOk || !win || win.webContents.isCrashed()) return;
    e.preventDefault();
    pushTo(win, 'closeRequest');
    const t = setTimeout(() => {
      closeOk = true;
      win?.close();
    }, 2000);
    ipcMain.once('closeReply' satisfies keyof Internal, (_e, ok: boolean) => {
      clearTimeout(t);
      if (!ok) return;
      closeOk = true;
      win?.close();
    });
  });
  on('closeApp', () => {
    closeOk = true;
    win?.close();
  });
  win.on('closed', () => {
    win = undefined;
  });
  // The app's menus (src/renderer/src/MenuBar.tsx): window and edit actions, done the way a native
  // menu's roles do them (on the focused element). Reload and devtools only in dev, as their keys above.
  handle('winAction', (a: WinAction): WinInfo | undefined => {
    const w = win;
    if (!w || w.isDestroyed()) return undefined;
    const wc = w.webContents;
    const dev = !!process.env.ELECTRON_RENDERER_URL;
    if (a === 'minimize') w.minimize();
    else if (a === 'maximize') w.isMaximized() ? w.unmaximize() : w.maximize();
    else if (a === 'reload' && dev) wc.reload();
    else if (a === 'devtools' && dev) wc.toggleDevTools();
    else if (a === 'undo' || a === 'redo' || a === 'cut' || a === 'copy' || a === 'paste' || a === 'selectAll') wc[a]();
    return { maximized: w.isMaximized(), version: app.getVersion(), electron: process.versions.electron, dev };
  });
  // The page's <title> must not take over the window title; updateTitle() owns it.
  win.on('page-title-updated', (e) => e.preventDefault());
  // Links in replies open in the default browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:') && !(process.env.ELECTRON_RENDERER_URL && url.startsWith(process.env.ELECTRON_RENDERER_URL))) {
      e.preventDefault();
      if (/^https?:/i.test(url)) void shell.openExternal(url);
    }
  });
  const diag = (msg: string) => {
    console.log('[preamp] ' + msg);
    if (SNAPSHOT) {
      try {
        writeFileSync(SNAPSHOT + '.log', msg + '\n', { flag: 'a' });
      } catch {
        /* ignore */
      }
    }
  };
  win.webContents.on('did-fail-load', (_e, code, desc, url) => diag(`fail-load ${code} ${desc} ${url}`));
  win.webContents.on('render-process-gone', (_e, d) => diag(`renderer gone: ${d.reason}`));
  win.webContents.on('unresponsive', () => diag('renderer unresponsive'));
  // Looking at the window again clears the "done while you were away" mark on the focused lane.
  win.on('blur', () => {
    for (const l of shown()) if (onScreen(l)) markSeen(l);
  });
  win.on('focus', () => {
    win?.flashFrame(false);
    // After the window's first frame back; roots read in the last 5 s are fresh enough.
    setTimeout(() => void refreshGit(undefined, 5000), 300);
    const f = focused();
    if (f) {
      f.recap = recapOf(f);
      push();
    }
    for (const l of shown()) if (l.unseen && onScreen(l)) {
      l.unseen = false;
      l.lastStatus = statusOf(l);
      push();
    }
  });
  if (SNAPSHOT) {
    // Renderer errors go to a log next to the screenshot, so a blank shot can be explained.
    win.webContents.on('console-message', (e) => {
      const ev = e as unknown as { level?: string; message?: string };
      if (ev.level === 'error' || ev.level === 'warning' || process.env.QUILL_LOG_ALL) {
        try {
          writeFileSync(SNAPSHOT + '.log', `${ev.level}: ${ev.message}
`, { flag: 'a' });
        } catch {
          /* ignore */
        }
      }
    });
    win.webContents.setFrameRate(30);
    win.webContents.on('paint', (_e, _dirty, image) => (lastFrame = image));
    win.webContents.once('did-finish-load', () => void snapshot(SNAPSHOT));
  }

  // Lanes: restore last time's (snapshot runs start clean), then a lane for a folder argument;
  // with nothing at all, one blank lane in C:\Dev like a new terminal tab.
  const saved = SNAPSHOT || DEMO ? undefined : restore();
  if (saved?.limits) Object.assign(limitsSeen, saved.limits);
  if (DEMO) {
    seedDemo();
    seedProjects(true);
    demoAgentTicker();
  }
  const back: (Lane | undefined)[] = [];
  for (const s of saved?.lanes ?? []) {
    if (!isDir(s.cwd)) {
      back.push(undefined);
      continue;
    }
    const l = addLane(s.cwd, { sessionId: s.sessionId, plan: s.plan, name: s.name, autoName: s.autoName, inheritedTitle: typeof s.inheritedTitle === 'string' ? s.inheritedTitle : undefined, focus: false, accountId: s.accountId, seed: s.seed, color: s.color, later: Array.isArray(s.later) ? s.later.filter((x) => x && typeof x.text === 'string').slice(0, 50) : undefined, follow: s.follow ? 'restore-followed' : 'restore', root: typeof s.root === 'string' ? s.root : undefined, brief: s.brief && typeof s.brief === 'object' ? s.brief : undefined, engine: s.engine === 'codex' || s.engine === 'antigravity' ? s.engine : undefined, projectId: typeof s.projectId === 'string' ? s.projectId : undefined, pinned: s.pinned === true, worker: !!s.orchestratorId && saved!.lanes.some((x) => x.savedId === s.orchestratorId && isDir(x.cwd)) });
    l.role = typeof s.role === 'string' ? s.role : undefined;
    l.allowOrchestration = s.allowOrchestration === true || undefined;
    l.teamNote = typeof s.teamNote === 'string' ? s.teamNote.slice(0, TEAM_NOTE_CAP) : undefined;
    back.push(l);
  }
  // Who works with whom, in this run's ids. What watched what is not restored: nothing starts a turn by itself on launch.
  relink(saved?.lanes ?? [], back.map((l) => l?.id)).forEach((x, i) => back[i] && Object.assign(back[i], x));
  restoreGoals(new Map((saved?.lanes ?? []).flatMap((s, i) => (s.savedId && back[i] ? [[s.savedId, back[i]!.id] as const] : []))));
  // First run of user projects: one per repo the restored sessions work in.
  seedProjects();
  const dir = argDir();
  if (dir) addLane(dir);
  else if (lanes.length && !DEMO) focusLane(lanes[Math.min(saved?.focused ?? 0, lanes.length - 1)].id); // demo picks its own
  if (!lanes.length) addLane(DEV);

  // QUILL_VIEW lets screenshots open a specific screen (inspector, accounts, council, ...).
  // QUILL_PALETTE, QUILL_CHASSIS and QUILL_GLOW (demo runs only) open it in that look without touching the stored one.
  const query: Record<string, string> = {};
  if (process.env.QUILL_VIEW) query.view = process.env.QUILL_VIEW;
  if (DEMO) query.demo = '1'; // the first-launch welcome stays out of demo runs (Welcome.tsx)
  if (DEMO) for (const k of ['palette', 'chassis', 'glow']) if (process.env[`QUILL_${k.toUpperCase()}`]) query[k] = process.env[`QUILL_${k.toUpperCase()}`]!;
  const qs = new URLSearchParams(query).toString();
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL + (qs ? `?${qs}` : ''));
  else win.loadFile(join(here, '../renderer/index.html'), qs ? { query } : undefined);
});

// The window draws its own timers ("Working 2m 14s"); main ticks only for what it shows itself. While the
// focused session works, the title's wave rolls on its own 240 ms timer (updateTitle). While any session works,
// a flush catches lane fields that change without a session event (it sends nothing when nothing changed).
// Once a minute, a flush lets overlap badges older than an hour drop off (liveConflicts reads the clock).
let beats = 0;
setInterval(() => {
  beats++;
  if (lanes.some((l) => l.session.state.busy)) push();
  else if (beats % 60 === 0) push();
  else updateTitle();
}, 1000).unref();

app.on('window-all-closed', () => {
  // A change still waiting out its debounce is written now, before the processes go.
  lanesWriter.flush();
  goalsWriter.flush();
  closedNamesWriter.flush();
  stopWatching();
  pidsWriter.flush();
  killAllTerminals();
  killSetupTokenPty();
  killGhLoginPty();
  for (const l of lanes) l.session.dispose();
  app.quit();
});
