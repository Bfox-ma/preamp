/** Moving a session to another account when its own runs out (handoff, Continue on), and polling plan usage (docs/systems/accounts-and-limits.md). */
import { AGY_ID, refreshAgy } from './agyAccount';
import { accountEnv, accountExists, type AccountInfo, accountLabel, fetchUsage, listAccounts, setSwitchPlan, switchPlan } from './accounts';
import { CODEX_ID, type CodexWindows, refreshCodex } from './codexAccount';
import { addLane, byId, customTitle, DEMO, engineFor, engineOf, focusLane, gitRun, type Lane, laneName, lanes, limitsSeen, push, sampleLimits, save, setLaneAccount, setRoot, SNAPSHOT } from './index';
import { workSoFar } from '../core/engine';
import { planReset } from '../core/limits';
import { isAbsolute } from 'node:path';
import type { LaneSummary } from './wire';
import { claudeExecutable, type State } from '../core/session';
import { app } from 'electron';
import { handle, on } from './ipc';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';

// ---- moving a session to another account when its own runs out (docs/systems/accounts-and-limits.md)
/** Accounts that hit a limit, until it resets (ms): never moved to before then. */
const exhaustedUntil = new Map<string, number>();
/** The first account in your order that is not left out, not the one that ran out, and has room (5-hour under 90%,
 *  week under 98%; an account never measured counts as having room). */
function nextAccount(from: string): string | undefined {
  const { order, off } = switchPlan();
  const now = Date.now();
  return order.find(
    (id) =>
      id !== from &&
      !off.includes(id) &&
      accountExists(id) &&
      (exhaustedUntil.get(id) ?? 0) < now &&
      (limitsSeen[id]?.five_hour?.pct ?? 0) < 90 &&
      (limitsSeen[id]?.seven_day?.pct ?? 0) < 98,
  );
}
/** A turn stopped at a usage limit: true when the session is being moved (it then does not wait for the reset). Waits
 *  for background tasks first, since the move restarts the process. */
export function onLimitHit(l: Lane): boolean {
  const from = l.procAccount ?? l.meta.accountId;
  const reset = l.session.limitResetsAt() ?? planReset(limitsSeen[from]);
  exhaustedUntil.set(from, reset ? reset * 1000 : Date.now() + 5 * 3_600_000);
  // Codex and Antigravity sessions, and Claude ones with no Claude account left: a card offers to carry the
  // conversation to another agent (Continue on...), never automatically (the agent changes).
  const to = DEMO || SNAPSHOT || engineOf(l) ? undefined : nextAccount(from);
  if (!to) {
    const options = handoffOptions(l, from);
    l.handoff = options.length ? { from, options } : undefined;
    push();
    return false;
  }
  void (async () => {
    const waiting = l.session.runningInBackground();
    if (waiting) {
      l.session.note(`${accountLabel(from)} hit its usage limit. Moving to ${accountLabel(to)} once ${waiting} background task${waiting === 1 ? '' : 's'} finish${waiting === 1 ? 'es' : ''}.`);
      const t0 = Date.now();
      while (lanes.includes(l) && l.session.runningInBackground() && Date.now() - t0 < 30 * 60_000) await new Promise((r) => setTimeout(r, 10_000));
      if (l.session.runningInBackground()) return l.session.note(`Background tasks are still running after 30 minutes: switch the account yourself when they finish.`);
    }
    if (!lanes.includes(l) || l.session.state.busy || (l.procAccount ?? l.meta.accountId) !== from) return;
    const pct = limitsSeen[to]?.five_hour?.pct;
    setLaneAccount(l.id, to);
    l.session.note(`${accountLabel(from)} hit its usage limit; moved to ${accountLabel(to)}${pct !== undefined ? ` (${Math.round(pct)}% of its 5 hours used)` : ''} and continuing.`);
    l.session.resumeAfterLimit();
  })();
  return true;
}
/** Accounts on another agent (or, for a Codex / Antigravity session, a Claude one too) with room to carry on. */
export function handoffOptions(l: Lane, from: string): string[] {
  const acc = listAccounts();
  const now = Date.now();
  const room = (id: string) => (exhaustedUntil.get(id) ?? 0) < now && (limitsSeen[id]?.five_hour?.pct ?? 0) < 90 && (limitsSeen[id]?.seven_day?.pct ?? 0) < 98;
  const claude = engineOf(l) ? acc.accounts.map((a) => a.id).filter((id) => !switchPlan().off.includes(id)).filter(room).slice(0, 1) : [];
  const others = [acc.codex?.id, acc.agy?.id].filter((id): id is string => !!id && id !== from && room(id));
  return [...claude, ...others];
}
export function handoffWire(h: { from: string; options: string[] }): NonNullable<LaneSummary['handoff']> {
  const all = [...listAccounts().accounts, listAccounts().codex, listAccounts().agy].filter((a): a is AccountInfo => !!a);
  return {
    from: accountLabel(h.from),
    options: h.options.map((id) => {
      const a = all.find((x) => x.id === id);
      return { id, label: a?.label ?? accountLabel(id), pct: limitsSeen[id]?.five_hour?.pct, color: a?.color };
    }),
  };
}
/** The agent a lane runs on, in words. */
const agentName = (l: Lane) => (engineOf(l) === 'codex' ? 'Codex' : engineOf(l) === 'antigravity' ? 'Antigravity' : 'Claude');
/**
 * Continue on... (2026-12-18): this session's conversation carried to another account, usually another agent. A new
 * session beside it gets the transcript (shown, and sent as text with its next message); the old one stays as it was.
 */
export async function continueOn(l: Lane, accountId: string): Promise<Lane | undefined> {
  const to = engineFor(accountId);
  if (!to && !accountExists(accountId)) return undefined;
  // What the next agent should know about the files: what this session edited, and what git has uncommitted.
  const base = l.meta.cwd.toLowerCase();
  const files = l.session.state.touched.map((p) => (isAbsolute(p) && p.toLowerCase().startsWith(base) ? p.slice(base.length + 1) : p).replace(/\\/g, '/'));
  const stat = l.meta.branch !== undefined ? await gitRun(l.meta.cwd, ['diff', 'HEAD', '--stat']).catch(() => '') : '';
  if (!lanes.includes(l)) return undefined;
  // One of the two carries on: the old session no longer does by itself when its limit resets.
  l.session.cancelAutoContinue();
  const n = addLane(l.meta.cwd, {
    ...(to ? { engine: to } : { accountId }),
    root: l.savedRoot,
    color: l.color,
    // A name you gave stays yours (autoName would be replaced by a title of its own).
    name: l.name,
    autoName: l.autoName ?? (customTitle(l) ? undefined : laneName(l)),
    inheritedTitle: customTitle(l),
    projectId: l.projectId,
    pinned: l.pinned,
    noteFrom: l.session.state.sessionId ?? l.noteFrom,
    continues: l.id,
    at: lanes.indexOf(l) + 1,
  });
  n.session.carryFrom({ name: laneName(l), agent: agentName(l), work: workSoFar([...new Set(files)], stat) }, l.session.state.entries);
  l.handoff = undefined;
  setRoot(n, l.meta.root);
  focusLane(n.id);
  save();
  return n;
}
on('continueOn', (laneId: string, accountId: string) => {
  const l = byId(laneId);
  if (l && typeof accountId === 'string' && !l.session.state.busy) void continueOn(l, accountId);
});
on('dismissHandoff', (laneId: string) => {
  const l = byId(laneId);
  if (l?.handoff) (l.handoff = undefined), push();
});
on('setSwitchPlan', (order: string[], off: string[]) => {
  if (!Array.isArray(order) || !Array.isArray(off)) return;
  setSwitchPlan(order, off);
  push();
});

/** Saved setup-token accounts can't read the usage endpoint (no user:profile scope), but Claude
 *  reports usage on every reply. So Sync sends each one a one-word Haiku message with no tools,
 *  settings or history and keeps the rate_limit numbers it answers with. Costs a sliver of usage. */
async function pingUsage(id: string): Promise<State['limits'] | undefined> {
  const out: State['limits'] = {};
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 60_000);
  try {
    const q = query({
      prompt: 'Reply with the single word ok.',
      options: {
        cwd: app.getPath('temp'),
        model: 'haiku',
        maxTurns: 1,
        tools: [],
        persistSession: false,
        settingSources: [],
        settings: { disableAllHooks: true },
        systemPrompt: 'Reply with the single word ok.',
        abortController: abort,
        env: { ...process.env, ...accountEnv(id) } as Record<string, string>,
        pathToClaudeCodeExecutable: claudeExecutable(),
        spawnClaudeCodeProcess: (o) => spawn(o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }),
      },
    });
    for await (const m of q) {
      if (m.type === 'rate_limit_event') {
        const r = m.rate_limit_info as typeof m.rate_limit_info & { unifiedWindows?: Record<string, { utilization?: number; resetsAt?: number }> };
        for (const [k, w] of Object.entries(r.unifiedWindows ?? {})) {
          if (typeof w?.utilization === 'number') out[k] = { pct: w.utilization * 100, resetsAt: w.resetsAt };
        }
        if (r.rateLimitType && typeof r.utilization === 'number') out[r.rateLimitType] = { pct: r.utilization * 100, resetsAt: r.resetsAt };
      } else if (m.type === 'result') break;
    }
  } catch {
    /* timed out or the account is signed out: keep the old numbers */
  } finally {
    clearTimeout(timer);
  }
  return Object.keys(out).length ? out : undefined;
}
/** The usage card's Sync: the default login by the usage endpoint, every saved account by pingUsage(). */
async function syncUsage() {
  await Promise.all([
    ...listAccounts().accounts.map(async (a) => {
      const u = (await fetchUsage(a.id)) ?? (a.id === 'default' ? undefined : await pingUsage(a.id));
      if (u) (limitsSeen[a.id] = { ...limitsSeen[a.id], ...u }), sampleLimits(a.id);
    }),
    pollCodex(),
    pollAgy(true),
  ]);
  push();
}
handle('syncUsage', () => (SNAPSHOT || DEMO ? undefined : syncUsage()));

/** How often the limit bars re-read usage while nothing is running (Claude Code's /usage endpoint). */
export const USAGE_EVERY = 60_000;
/** Reads every account's live usage, as Claude Code's /usage does, so the bars move without a turn running. */
export async function pollUsage() {
  for (const a of listAccounts().accounts) {
    const u = await fetchUsage(a.id);
    if (!u || !Object.keys(u).length) continue;
    limitsSeen[a.id] = { ...limitsSeen[a.id], ...u };
    sampleLimits(a.id);
  }
  await pollCodex();
  await pollAgy();
  push();
}
/** The Antigravity login's plan limits (agyAccount.ts: `agy usage`, at most every five minutes), under its own id. */
export async function pollAgy(force = false) {
  const u = await refreshAgy(force);
  if (!u) return;
  limitsSeen[AGY_ID] = { ...limitsSeen[AGY_ID], ...u };
  sampleLimits(AGY_ID);
}
/** The Codex login's plan limits (codexAccount.ts), under its own id. */
export async function pollCodex() {
  const u = await refreshCodex();
  if (u) setCodexLimits(u);
}
export function setCodexLimits(u: CodexWindows) {
  limitsSeen[CODEX_ID] = { ...limitsSeen[CODEX_ID], ...u };
  sampleLimits(CODEX_ID);
}
