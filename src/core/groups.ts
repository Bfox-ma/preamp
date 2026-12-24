// Collapsed tool groups, the way terminal Claude Code's fullscreen renderer draws them:
// 'Read 2 files, ran 3 shell commands'. Pure functions over the transcript model (safe in the renderer).
import type { Entry, ToolCall } from './session.js';
import type { GitOp } from './tools.js';

/** A run of summary text: plain, bold (counts, shas, branches), or a green / red line count. */
export type Seg = string | { b: string } | { add: string } | { del: string };

export type Group = {
  kind: 'group';
  /** Stable per group: its first call's id. */
  key: string;
  /** Index (in entries) of the entry holding its first call. */
  i: number;
  calls: ToolCall[];
  /** Still working: the blinking bullet, present tense, trailing '…' and the hint line. */
  active: boolean;
  /** The summary, parts joined by ', ', first letter capitalised. Empty: draws nothing (absorbed tools only). */
  parts: Seg[];
  /** The same counts as one strip cell per kind ('READ 2 · BASH 3'), for the collapsed strip (ADR 0026). */
  cells: Cell[];
  /** Active only: the dim '⎿' line (the last file read, "pattern" or '$ cmd'). */
  hint?: string;
  /** Active only: when its newest running call started (ms), for ' · 12s'. */
  since?: number;
  /** Dim lines under the summary: 'Blocked by auto mode', 'Not run · rejected'. */
  notes: string[];
  /** The group's last shell call, when it failed (not a refusal or a cut): its error shows under the summary. */
  failed?: ToolCall;
  /** The first cut shell (or MCP) call: its '$ cmd' (2 lines, then '…') under the summary. */
  cutCmd?: string;
};

/**
 * One cell of a collapsed group's strip (ADR 0026): a kind label and its count (or the bold part a git step
 * names), with a lamp when a call of that kind errored or is running. Same counting rules as summary().
 */
export type Cell = { k: string; n: string; add?: string; del?: string; st?: 'error' | 'working' };

export type Item =
  /** Any entry other than tool calls, drawn as before (i: its index in entries). */
  | { kind: 'entry'; e: Entry; i: number }
  /** A tool call drawn as its own full row (non-collapsible, or popped out of its group). */
  | { kind: 'call'; call: ToolCall; i: number }
  | Group;

/** System-ish rows that do not break a group: held and drawn after it. */
const HELD = new Set<Entry['kind']>(['perm', 'turn', 'info', 'error']);

/** Leaves its group as a full row: a file-changing shell command, or an absorbed Todo / Task call that failed. */
export const popsOut = (c: ToolCall) => !!c.fold && (!!c.fold.popOut || (!!c.fold.popOnError && c.status === 'error' && !c.rejected));

/**
 * The transcript as the fullscreen CLI lays it out: collapsible calls gather into groups that assistant
 * text, a non-collapsible call or a prompt ends; perm / turn / info / error rows inside a run are held
 * and drawn after the group. The same entries always give the same items (live, resumed and followed).
 */
export function groupEntries(entries: Entry[], busy: boolean, breakAt = -1): Item[] {
  const items: Item[] = [];
  let run: ToolCall[] = [];
  let runAt = 0;
  let held: Item[] = [];
  const flush = () => {
    if (run.length) items.push(makeGroup(run, runAt));
    items.push(...held);
    run = [];
    held = [];
  };
  entries.forEach((e, i) => {
    if (!e) return;
    // The 'Since you left' line sits here: calls on either side of it never share a group.
    if (i === breakAt) flush();
    if (e.kind === 'tools') {
      for (const call of e.calls) {
        if (call.fold && !popsOut(call)) {
          if (!run.length) runAt = i;
          run.push(call);
        }
        else {
          flush();
          items.push({ kind: 'call', call, i });
        }
      }
      return;
    }
    // A background agent's notice starts its own turn: it breaks the group (SPEC 2), unlike other held rows.
    if ((HELD.has(e.kind) && !(e.kind === 'info' && e.tone === 'task')) || (e.kind === 'assistant' && !e.text.trim())) {
      (run.length ? held : items).push({ kind: 'entry', e, i });
      return;
    }
    flush();
    items.push({ kind: 'entry', e, i });
  });
  flush();
  // Active: a call still running, or the turn is going and nothing but held rows came after the group.
  let tail = true;
  for (let k = items.length - 1; k >= 0; k--) {
    const it = items[k];
    if (it.kind === 'group') {
      const running = it.calls.filter((c) => c.status === 'running');
      if (busy && (running.length || tail)) finishActive(it, running);
      else it.parts = summary(it.calls, false, !busy);
      it.cells = cells(it.calls, !busy);
      const cut = it.calls.find((c) => isCut(c, !busy));
      if (cut) it.cutCmd = cutLine(cut);
      tail = false;
    } else if (!(it.kind === 'entry' && (HELD.has(it.e.kind) || (it.e.kind === 'assistant' && !it.e.text.trim())))) tail = false;
  }
  return items;
}

function makeGroup(calls: ToolCall[], i: number): Group {
  const auto = calls.filter((c) => c.denial === 'auto').length;
  const rule = calls.filter((c) => c.denial === 'rule').length;
  const rejected = calls.filter((c) => c.rejected && !c.denial).length;
  const one = calls.length === 1;
  const acts = (n: number) => `${n} ${n === 1 ? 'action' : 'actions'}`;
  const notes: string[] = [];
  if (auto) notes.push(`${one ? 'Blocked by auto mode' : `${acts(auto)} blocked by auto mode`} · /permissions to review`);
  if (rule) notes.push(`${one ? 'Not run' : `${acts(rule)} not run`} · permission denied`);
  if (rejected) notes.push(`${one ? 'Not run' : `${acts(rejected)} not run`} · rejected`);
  // Only the group's last shell call: an earlier failure the later commands got past is not shown.
  const lastShell = [...calls].reverse().find(isShell);
  const failed = lastShell && lastShell.status === 'error' && !lastShell.rejected && !lastShell.denial && !lastShell.cut ? lastShell : undefined;
  return { kind: 'group', key: calls[0].id, i, calls, active: false, parts: [], cells: [], notes, failed };
}

const isShell = (c: ToolCall) => c.name === 'Bash' || c.name === 'PowerShell';

/** A call that never got its result and counts as 'no result recorded' (cut shell and MCP calls only, as the CLI has it). */
const isCut = (c: ToolCall, ended: boolean) => (!!c.cut || (ended && c.status === 'running')) && (isShell(c) || c.fold?.kind === 'mcp');

/** A cut call's line under the summary: '$ cmd' at most 2 lines, then '…'; an MCP call's own row text. */
function cutLine(c: ToolCall): string | undefined {
  if (isShell(c)) {
    const hint = c.fold?.hint;
    if (!hint) return undefined;
    const ls = hint.replace(/^\$ /, '').split('\n');
    return `$ ${ls.slice(0, 2).join('\n')}${ls.length > 2 ? '…' : ''}`;
  }
  const label = c.label ?? c.name;
  const arg = c.arg ?? c.summary;
  return arg ? `${label}(${arg})` : label;
}

function finishActive(g: Group, running: ToolCall[]) {
  g.active = true;
  g.parts = summary(g.calls, true, false);
  g.cells = cells(g.calls, false);
  const withHint = [...g.calls].reverse().find((c) => c.fold?.hint && c.fold.kind !== 'absorb');
  g.hint = withHint?.fold?.hint;
  const newest = running.reduce((a, c) => Math.max(a, new Date(c.at).getTime()), 0);
  if (newest) g.since = newest;
}

const plural = (n: number, one: string, many = one + 's') => (n === 1 ? one : many);

/** The group's summary parts in the CLI's order and tense ('Read 2 files, ran 1 shell command'). */
export function summary(calls: ToolCall[], active: boolean, ended: boolean): Seg[] {
  // Shell and MCP calls that never got a result: 'no result recorded', and out of their own counts.
  const cut = calls.filter((c) => isCut(c, ended));
  const live = calls.filter((c) => !cut.includes(c));
  const of = (k: string) => live.filter((c) => c.fold?.kind === k);
  const parts: Seg[][] = [];
  const add = (verb: [string, string], rest: Seg[]) => parts.push([active ? verb[1] : verb[0], ...(rest.length ? [' ', ...rest] : [])]);

  const scratch = of('scratch');
  if (scratch.length) {
    // Counted from each call's input (new / old strings, Write's content), as the CLI does.
    const a = scratch.reduce((n, c) => n + (c.fold?.add ?? 0), 0);
    const r = scratch.reduce((n, c) => n + (c.fold?.del ?? 0), 0);
    add(['made', 'making'], [{ b: String(scratch.length) }, ` scratchpad ${plural(scratch.length, 'edit')}`, ...(a || r ? [' ', { add: `+${a}` }, ' ', { del: `-${r}` }] : [])]);
  }
  // Git and PR steps (fullscreen only), past tense even while active, as the CLI has them.
  const git = live.flatMap((c) => c.fold?.git ?? []);
  const commits = (k: string) => git.filter((o): o is Extract<GitOp, { sha: string }> => o.kind === k).map((o) => o.sha);
  for (const [k, word] of [['committed', 'committed'], ['amended', 'amended commit'], ['cherry-picked', 'cherry-picked']] as const) {
    const shas = commits(k);
    if (shas.length) parts.push([word, ' ', { b: shas.join(', ') }]);
  }
  const pushes = [...new Set(git.flatMap((o) => (o.kind === 'push' ? [o.branch] : [])))];
  if (pushes.length) parts.push(['pushed to', ' ', { b: pushes.join(', ') }]);
  for (const o of git) if (o.kind === 'merged' || o.kind === 'rebased') parts.push([o.kind === 'merged' ? 'merged' : 'rebased onto', ' ', { b: o.ref }]);
  const PR_WORD: Record<string, string> = {
    created: 'created',
    edited: 'edited',
    merged: 'merged',
    commented: 'commented on',
    closed: 'closed',
    reopened: 'reopened',
    ready: 'marked ready',
    draft: 'marked draft',
    'auto-merge-enabled': 'enabled auto-merge on',
    'auto-merge-disabled': 'disabled auto-merge on',
  };
  for (const o of git) if (o.kind === 'pr') parts.push([PR_WORD[o.action], ' ', { b: `${o.mr ? 'MR !' : 'PR #'}${o.number}` }]);

  const search = of('search').length;
  if (search) add(['searched for', 'searching for'], [{ b: String(search) }, ` ${plural(search, 'pattern')}`]);
  const reads = of('read');
  const paths = new Set(reads.flatMap((c) => (c.fold?.path ? [c.fold.path.replace(/\\/g, '/').toLowerCase()] : [])));
  const nRead = paths.size > 0 ? paths.size : reads.length;
  if (nRead) add(['read', 'reading'], [{ b: String(nRead) }, ` ${plural(nRead, 'file')}`]);
  const list = of('list').length;
  if (list) add(['listed', 'listing'], [{ b: String(list) }, ` ${plural(list, 'directory', 'directories')}`]);
  const mcp = of('mcp');
  if (mcp.length) {
    const labels = [...new Set(mcp.map((c) => c.fold?.server ?? ''))].filter(Boolean).join(', ') || 'MCP';
    // Failed MCP calls are left out of the count (the CLI's failedMcpCallCount).
    const n = mcp.filter((c) => c.status !== 'error').length;
    add(['called', 'calling'], [labels, ...(n > 1 ? [' ', { b: String(n) }, ' times'] : [])]);
  }
  const shell = of('shell').filter((c) => !c.fold?.git?.length).length;
  if (shell) add(['ran', 'running'], [{ b: String(shell) }, ` shell ${plural(shell, 'command')}`]);
  if (cut.length) parts.push(['no result recorded for', ' ', { b: String(cut.length) }, ` ${parts.length ? 'other ' : ''}${plural(cut.length, 'call')}`]);
  const memRead = new Set(of('memread').map((c) => c.fold?.path ?? c.id)).size;
  if (memRead) add(['recalled', 'recalling'], [{ b: String(memRead) }, ` ${plural(memRead, 'memory', 'memories')}`]);
  const memWrite = of('memwrite').length;
  if (memWrite) add(['wrote', 'writing'], [{ b: String(memWrite) }, ` ${plural(memWrite, 'memory', 'memories')}`]);

  const out: Seg[] = [];
  parts.forEach((p, i) => {
    if (i) out.push(', ');
    out.push(...p);
  });
  if (typeof out[0] === 'string') out[0] = out[0].charAt(0).toUpperCase() + out[0].slice(1);
  return out;
}

/**
 * The strip's cells (ADR 0026): summary()'s counts in its order, one cell per kind, the kind named by the tool the
 * CLI shows for it (READ, SEARCH, BASH or POWERSHELL, the MCP server's name). Git steps keep their words.
 */
export function cells(calls: ToolCall[], ended: boolean): Cell[] {
  const cut = calls.filter((c) => isCut(c, ended));
  const live = calls.filter((c) => !cut.includes(c));
  const of = (k: string) => live.filter((c) => c.fold?.kind === k);
  const out: Cell[] = [];
  const st = (cs: ToolCall[]): Cell['st'] =>
    cs.some((c) => c.status === 'error' && !c.rejected && !c.denial) ? 'error' : cs.some((c) => c.status === 'running' && !c.cut) ? 'working' : undefined;
  const add = (k: string, n: number, cs: ToolCall[], extra: Partial<Cell> = {}) => {
    if (!n) return;
    const s = st(cs);
    out.push({ k, n: String(n), ...extra, ...(s ? { st: s } : {}) });
  };
  const scratch = of('scratch');
  if (scratch.length) {
    const a = scratch.reduce((n, c) => n + (c.fold?.add ?? 0), 0);
    const r = scratch.reduce((n, c) => n + (c.fold?.del ?? 0), 0);
    add('Scratchpad', scratch.length, scratch, a || r ? { add: `+${a}`, del: `-${r}` } : {});
  }
  const git = live.flatMap((c) => c.fold?.git ?? []);
  for (const [k, word] of [['committed', 'Committed'], ['amended', 'Amended'], ['cherry-picked', 'Cherry-picked']] as const) {
    const shas = git.filter((o): o is Extract<GitOp, { sha: string }> => o.kind === k).map((o) => o.sha);
    if (shas.length) out.push({ k: word, n: shas.join(', ') });
  }
  const pushes = [...new Set(git.flatMap((o) => (o.kind === 'push' ? [o.branch] : [])))];
  if (pushes.length) out.push({ k: 'Pushed', n: pushes.join(', ') });
  for (const o of git) if (o.kind === 'merged' || o.kind === 'rebased') out.push({ k: o.kind === 'merged' ? 'Merged' : 'Rebased', n: o.ref });
  for (const o of git) if (o.kind === 'pr') out.push({ k: o.action === 'created' ? 'PR' : `PR ${o.action}`, n: `${o.mr ? '!' : '#'}${o.number}` });
  const search = of('search');
  add('Search', search.length, search);
  const reads = of('read');
  const paths = new Set(reads.flatMap((c) => (c.fold?.path ? [c.fold.path.replace(/\\/g, '/').toLowerCase()] : [])));
  add('Read', paths.size > 0 ? paths.size : reads.length, reads);
  const list = of('list');
  add('List', list.length, list);
  const mcp = of('mcp');
  if (mcp.length) {
    const label = [...new Set(mcp.map((c) => c.fold?.server ?? ''))].filter(Boolean).join(', ') || 'MCP';
    // Failed MCP calls are left out of the count (the CLI's failedMcpCallCount).
    const n = mcp.filter((c) => c.status !== 'error').length;
    const s = st(mcp);
    out.push({ k: label, n: String(n), ...(s ? { st: s } : {}) });
  }
  const shell = of('shell').filter((c) => !c.fold?.git?.length);
  const shellName = shell.every((c) => c.name === 'PowerShell') ? 'PowerShell' : shell.every((c) => c.name !== 'PowerShell') ? 'Bash' : 'Shell';
  add(shellName, shell.length, shell);
  if (cut.length) out.push({ k: 'No result', n: String(cut.length) });
  const memRead = of('memread');
  add('Recalled', new Set(memRead.map((c) => c.fold?.path ?? c.id)).size, memRead);
  const memWrite = of('memwrite');
  add('Memory', memWrite.length, memWrite);
  return out;
}

/** A summary as plain text (scripts, titles). */
export const segText = (parts: Seg[]) => parts.map((p) => (typeof p === 'string' ? p : 'b' in p ? p.b : 'add' in p ? p.add : p.del)).join('');
