// /race (ADR 0034, docs/systems/orchestration.md): the same prompt on two agents, each in its own worktree of the
// repo's current HEAD. When a racer's turn ends its changes are counted and the project's check runs on its branch;
// Merge winner merges one through the ordinary worktree Merge and offers to discard the other. The pure rules are in
// src/core/orchestration.ts. A race lives as long as both sessions are open and is not saved.
import { dialog } from 'electron';
import { APP_NAME } from '../core/app';
import { newSide, parseRace, raceBlock, raceBrief, type RaceEngine, type RaceSide, sideChecked, sideEnded, sideStarted, sumNumstat } from '../core/orchestration';
import { engineLabel } from '../core/tools';
import { AGY_ID } from './agyAccount';
import { CODEX_ID } from './codexAccount';
import { gitAt } from './ipc-files';
import { handle } from './ipc';
import { claudeAccountFor } from './ipc-review';
import { dropLaneTree, gitWrite, mergeLane } from './ipc-worktrees';
import { addLane, byId, DEMO, engineOf, focusLane, gitRun, type Lane, laneName, lanes, pushNow, push, refreshGit, showPanes, SNAPSHOT, win } from './index';
import { signedIn } from './orchestrate';
import { readSetup, runCheck } from './projectsetup';
import { createWorktree, discardWorktree, gitErr, repoOf } from './worktrees';

export type Race = { id: string; prompt: string; repo: string; ids: [string, string]; sides: Record<string, RaceSide>; checks: Promise<unknown>; /** Stops the check running now, so its folder can go. */ stop?: AbortController };
/** What the comparison bar gets: both racers, in the order they were named. */
export type RaceWire = { id: string; prompt: string; check?: string; sides: ({ laneId: string; name: string; engine: string; block?: string } & RaceSide)[] };

const CHECK_MS = 20 * 60_000;
let seq = 0;
const other = (l: Lane) => (l.race ? byId(l.race.ids.find((id) => id !== l.id) ?? '') : undefined);
/** Both racers are still open. */
const live = (l: Lane) => !!l.race && lanes.includes(l) && !!other(l);

export function raceWire(l: Lane): RaceWire | undefined {
  const r = l.race;
  if (!r || !live(l)) return undefined;
  return {
    id: r.id,
    prompt: r.prompt.slice(0, 200),
    check: DEMO ? 'npm run check' : readSetup(r.repo).check,
    sides: r.ids.map((id) => {
      const x = byId(id)!;
      return { laneId: id, name: laneName(x), engine: engineLabel(engineOf(x) ?? 'claude'), block: raceBlock(r.sides[id]), ...r.sides[id] };
    }),
  };
}

/** Start one: both worktrees first, so a failure leaves nothing half made. Resolves to the error text, if any. */
handle('startRace', async (laneId: string, args: string): Promise<string | undefined> => {
  const l = byId(laneId);
  if (!l) return 'This session is closed.';
  const signed = (['claude', 'codex', 'antigravity'] as RaceEngine[]).filter(signedIn);
  const p = parseRace(args, signed);
  if ('error' in p) return p.error;
  if (DEMO || SNAPSHOT) return 'Demo run: no race started';
  const repo = await repoOf(gitRun, l.meta.worktree?.repo ?? l.meta.root).catch(() => undefined);
  if (!repo) return 'A race needs a git repository: each agent works in its own worktree.';
  const account = (e: RaceEngine) => (e === 'codex' ? CODEX_ID : e === 'antigravity' ? AGY_ID : claudeAccountFor(l));
  const accounts = [account(p.a), account(p.b)];
  if (accounts.some((x) => !x)) return 'No Claude account has room right now.';
  const trees: { path: string; branch: string }[] = [];
  try {
    trees.push(await createWorktree(gitWrite, repo));
    trees.push(await createWorktree(gitWrite, repo));
  } catch (e) {
    if (trees[0]) await discardWorktree(gitWrite, trees[0].path, async () => {}).catch(() => {});
    return `Could not make the worktrees: ${gitErr(e)}`;
  }
  const short = p.prompt.replace(/\s+/g, ' ').slice(0, 28);
  const at = lanes.indexOf(l) + 1;
  const two = [p.a, p.b].map((e, i) => addLane(trees[i].path, { name: `${engineLabel(e)}: ${short}`, focus: false, accountId: accounts[i], at: at + i, projectId: l.projectId }));
  const race: Race = { id: `r${Date.now().toString(36)}${seq++}`, prompt: p.prompt, repo, ids: [two[0].id, two[1].id], sides: { [two[0].id]: newSide(), [two[1].id]: newSide() }, checks: Promise.resolve() };
  for (const x of two) {
    x.race = race;
    x.session.setPermissionMode('acceptEdits');
  }
  await Promise.all(two.map((x) => refreshGit(x).catch(() => {})));
  for (const x of two) void x.session.send(raceBrief(p.prompt));
  // Both on screen side by side, the first with the keyboard.
  showPanes(two.map((x) => x.id));
  focusLane(two[0].id);
  pushNow();
  return undefined;
});

export function raceTurnStarted(l: Lane) {
  if (l.race && live(l)) l.race.sides[l.id] = sideStarted(l.race.sides[l.id]);
}

/** A racer's turn ended: count what its branch changed, then run the project's check there (one check at a time). */
export async function raceTurnEnded(l: Lane) {
  const r = l.race;
  if (!r || !live(l) || DEMO || SNAPSHOT) return;
  const at = r.sides[l.id].turn;
  const git = gitAt(l.meta.cwd);
  await refreshGit(l).catch(() => {});
  const into = l.meta.worktree?.into ?? 'HEAD';
  const base = (await git(['merge-base', into, 'HEAD']).catch(() => '')).trim() || 'HEAD';
  const [stat, status, extra] = await Promise.all([
    git(['diff', '--numstat', base]).catch(() => ''),
    git(['status', '--porcelain']).catch(() => ''),
    git(['ls-files', '--others', '--exclude-standard']).catch(() => ''),
  ]);
  if (!live(l) || r.sides[l.id].turn !== at) return; // it moved on while git ran
  const d = sumNumstat(stat);
  d.files += extra.split('\n').filter((x) => x.trim()).length;
  const cmd = readSetup(r.repo).check;
  r.sides[l.id] = sideEnded(r.sides[l.id], { ...d, dirty: !!status.trim() }, { failed: !!l.session.state.turnError, hasCheck: !!cmd });
  push();
  if (r.sides[l.id].state !== 'checking' || !cmd) return;
  const turn = r.sides[l.id].turn;
  // Two checks at once would fight over the machine (and make each other slow enough to fail).
  r.checks = r.checks.then(async () => {
    if (!live(l) || r.sides[l.id].turn !== turn) return;
    r.stop = new AbortController();
    const c = await runCheck(l.meta.cwd, cmd, CHECK_MS, r.stop.signal);
    if (r.stop.signal.aborted) return;
    r.sides[l.id] = sideChecked(r.sides[l.id], turn, { ok: c.ok, ms: c.ms, timedOut: c.timedOut });
    push();
  }).catch(() => {});
}

/** Merge winner: one box that says what happens to the other, then the ordinary Merge (and Discard). */
handle('raceMerge', async (laneId: string): Promise<string | undefined> => {
  const l = byId(laneId);
  const lost = l && other(l);
  const r = l?.race;
  if (!l || !r || !lost || !win) return 'This race is over.';
  if (DEMO || SNAPSHOT) return 'Demo run: nothing merged';
  const block = raceBlock(r.sides[l.id]);
  if (block) return `${laneName(l)}: ${block}.`;
  const w = l.meta.worktree;
  const s = r.sides[lost.id];
  const c = r.sides[l.id].check;
  const a = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Merge and discard the other', 'Merge only', 'Cancel'],
    defaultId: 1,
    cancelId: 2,
    title: APP_NAME,
    message: `Merge ${laneName(l)} into ${w?.into ?? 'the branch'}?`,
    detail: [
      c && !c.ok ? 'Its check failed.' : r.sides[l.id].state === 'checking' ? 'Its check has not finished; merging stops it.' : '',
      `Discarding deletes ${laneName(lost)}: its session, folder and branch${s.files ? `, with changes in ${s.files} ${s.files === 1 ? 'file' : 'files'}` : ''}${s.state === 'working' ? '. It is still working' : ''}. It cannot be undone.`,
    ].filter(Boolean).join('\n\n'),
  });
  if (a.response === 2) return undefined;
  r.stop?.abort();
  const err = await mergeLane(l.id);
  if (err) {
    // Nothing merged: the other racer is kept, and a check that was stopped for it counts as not run.
    for (const id of r.ids) if (r.sides[id].state === 'checking') r.sides[id] = { ...r.sides[id], state: 'done' };
    push();
    return err;
  }
  return a.response === 0 && lanes.includes(lost) ? dropLaneTree(lost.id) : undefined;
});

/** Demo only: two seeded sessions as a race. */
export function demoRace(a: Lane, b: Lane) {
  a.race = b.race = {
    id: 'demo-race',
    prompt: 'Add keyboard search to the knowledge base',
    repo: a.meta.root,
    ids: [a.id, b.id],
    sides: {
      [a.id]: { ...newSide(), state: 'done', files: 4, add: 182, del: 36, check: { ok: true, ms: 48_000 } },
      [b.id]: { ...newSide(), state: 'done', files: 7, add: 311, del: 90, check: { ok: false, ms: 52_000 } },
    },
    checks: Promise.resolve(),
  };
}
