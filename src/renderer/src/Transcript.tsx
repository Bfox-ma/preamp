import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Rich } from './Rich';
import { CliDiff, rowsFromHunks } from './Prompts';
import { type RewindAsk } from './Rewind';
import { CallHead, callLamp, callTime, CopyButton, getWrap, Ro, toolName } from './ui';
import { GoalKey } from './Goals';
import { SendToKey } from './Team';
import { AgentCommsCard } from './AgentComms';
import { parseAgentMessage } from '../../core/orchestration';
import { Ico } from './icons';
import { tok, AgentRow, useTick } from './Agents';
import { CouncilCallRow } from './Council';
import { WorkflowCallTail } from './Workflow';
import { ContextGridView } from './Dialogs';
import type { AgentWire, LaneStatus, WireState, WorkflowRunWire } from '../../main/index';
import type { Entry, RetryState, ToolCall } from '../../core/session';
import { agentLabel, COUNCIL_TOOL, BASH_DIFF_SHARED, BASH_DIFF_TREE_MOVED, cliDuration, doneAt, fmtDuration, turnVerb, type BashDiff } from '../../core/tools';
import { thoughtLine } from '../../core/turns';
import { HANDOFF } from '../../core/wrapup';
import { groupEntries, segText, type Group } from '../../core/groups';
import { langForPath, tokenize, tokenizeCached, tokenStyle, type ThemedToken } from './highlight';
import { doneWord, spinnerWord, useWords } from './verbs';
import { ActivityMark } from './ActivityMark';
import { DraftRow } from './Draft';
import { ChatImages } from './ChatImages';

/*
 * The transcript (docs/systems/chat-transcript.md): the memoised row list (`Transcript`), one entry
 * (`EntryView`), tool rows and their output (`CallView`, `ToolRow`, `ToolOutput`, `GroupRow`), the terminal
 * width probe (`ColsProbe`, `useCols()`) and the spinner line (`Working`, `RetryLine`,
 * `RunningLine`). The pane around it is `Pane`.
 */

const hm = (d?: Date) => (d ? new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');
/** A prompt's send time as a readout: '10:34' with 'PM' as the unit (ADR 0026). */
function TimeRo({ d }: { d: Date }) {
  const t = hm(d);
  const m = /^(.*?)\s*([^\d\s]+)$/.exec(t);
  return (
    <span className="hf-ro you-time">
      {m ? m[1] : t}
      {m && <span className="hf-u">{m[2]}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- transcript pieces

const SHELLS = /^(Bash|PowerShell|BashOutput)$/;
/** Tools whose question is answered in a box (plan approval, Claude's questions). */
const PROMPT_TOOLS = /^(ExitPlanMode|AskUserQuestion)$/;

/** '  \u23bf  ' then the first line; later lines hang under the first. */
function Elbow({ children, className = '', bodyRef }: { children: React.ReactNode; className?: string; bodyRef?: React.Ref<HTMLDivElement> }) {
  return (
    <div className={`cli-out ${className}`}>
      <span className="elbow" aria-hidden="true">{'\u23bf'}</span>
      <div className="cli-out-body" ref={bodyRef}>{children}</div>
    </div>
  );
}

/** A monospace font's character width, measured once per font string. */
const charWidths = new Map<string, number>();
let measureCtx: CanvasRenderingContext2D | null | undefined;
function charWidth(font: string): number {
  let w = charWidths.get(font);
  if (w === undefined) {
    measureCtx ??= document.createElement('canvas').getContext('2d');
    if (!measureCtx) return 0;
    measureCtx.font = font;
    w = measureCtx.measureText('0'.repeat(20)).width / 20;
    charWidths.set(font, w);
  }
  return w;
}

/**
 * The output column's width in monospace characters, measured once per pane (ColsProbe) and read by every tool
 * row in it. 0 outside a pane's transcript (agent and run views): those rows measure themselves (useCols).
 */
export const ColsCtx = React.createContext(0);
/** The last width a pane measured, so a newly mounted pane starts close to right (one fewer render). */
export let lastCols = 0;

/** Monospace columns that fit in an element, kept current as it resizes (0 until measured; no ref, no work). */
function useCols(ref: React.RefObject<HTMLElement | null> | null): number {
  const [cols, setCols] = useState(0);
  useLayoutEffect(() => {
    const el = ref?.current;
    if (!el) return;
    const measure = () => {
      const ch = charWidth(getComputedStyle(el).font);
      if (ch > 0) setCols(Math.max(10, Math.floor(el.clientWidth / ch)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return cols;
}

/**
 * An empty tool-output row at the end of the pane's transcript, laid out like every other one (elbow, body), so
 * one ResizeObserver gives the body width all rows share. Zero height, no margin, not a row (no
 * content-visibility). A hidden pane (display none) measures 0 and keeps its last value.
 */
export function ColsProbe({ onCols }: { onCols: (n: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const ch = w ? charWidth(getComputedStyle(el).font) : 0;
      if (ch <= 0) return;
      lastCols = Math.max(10, Math.floor(w / ch));
      onCols(lastCols);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="cols-probe" aria-hidden="true" style={{ height: 0, margin: 0, overflow: 'hidden', visibility: 'hidden' }}>
      <div className="cli-out">
        <span className="elbow" />
        <div className="cli-out-body" ref={ref} />
      </div>
    </div>
  );
}

/**
 * The CLI's collapsed preview counts screen rows, not lines: each line is cut into rows as wide as the
 * output column, the first 3 rows show (4 when only one more would be hidden), and '+N lines' counts rows.
 */
function foldRows(body: string[], cols: number): { rows: string[]; hidden: number } {
  const all: string[] = [];
  for (const raw of body) {
    const l = raw.trimEnd();
    if (!l.trim() && !all.length) continue;
    if (l.length <= cols) all.push(l);
    else for (let i = 0; i < l.length; i += cols) all.push(l.slice(i, i + cols).trimEnd());
  }
  const extra = all.length - 3;
  if (extra === 1) return { rows: all, hidden: 0 };
  return { rows: all.slice(0, 3), hidden: Math.max(0, extra) };
}

/** Text with some parts bold (the CLI's bold counts and paths): the first match of each part, in order. */
function Bolded({ text, bold }: { text: string; bold?: string[] }) {
  if (!bold?.length) return <>{text}</>;
  const out: React.ReactNode[] = [];
  let rest = text;
  bold.forEach((b, i) => {
    const at = b ? rest.indexOf(b) : -1;
    if (at < 0) return;
    if (at > 0) out.push(rest.slice(0, at));
    out.push(<b key={i}>{b}</b>);
    rest = rest.slice(at + b.length);
  });
  out.push(rest);
  return <>{out}</>;
}

/** What a finished call printed: summary, output lines (first few unless Ctrl O), the diff. */
function ToolOutput({ c, expanded, sumHint }: { c: ToolCall; expanded: boolean; /** Dim text after the summary (a Workflow row's ctrl+o hint). */ sumHint?: string }) {
  const r = c.result;
  const bodyRef = useRef<HTMLDivElement>(null);
  const shared = useContext(ColsCtx);
  const own = useCols(shared ? null : bodyRef);
  const cols = shared || own;
  const err = c.status === 'error' && !r?.dim;
  if (c.rejected) {
    const what = c.name === 'Write' ? `write to ${c.arg}` : /^(Edit|MultiEdit|NotebookEdit)$/.test(c.name) ? `update to ${c.arg}` : `${c.label ?? c.name}`;
    return (
      <Elbow className="dim">
        <div>User rejected {what}</div>
        {c.note && <div className="cli-note">{c.note}</div>}
      </Elbow>
    );
  }
  if (!r) {
    if (c.status === 'running' && SHELLS.test(c.name)) return <RunningLine c={c} />;
    // The app's long tools (consult_agent, wait_for_sessions) say what they are doing while they run.
    if (c.status === 'running' && c.progress) return <Elbow className="dim">{c.progress}</Elbow>;
    return null;
  }
  const body = r.body ?? [];
  // Collapsed, the first few lines skip blank ones (the CLI's preview never shows an empty row).
  let shown: string[];
  let used: number;
  if (expanded) {
    shown = body;
    used = body.length;
  } else {
    const want = Math.min(body.length, r.show ?? 0);
    shown = [];
    used = 0;
    while (used < body.length && shown.length < want) {
      if (r.start !== undefined || body[used].trim()) shown.push(body[used]);
      used++;
    }
  }
  let hidden = Math.max(0, (r.total ?? body.length) - used);
  // Plain output (shell and the like): fold by screen rows like the CLI, at this pane's width.
  if (!expanded && r.start === undefined && (r.show ?? 0) > 0 && cols > 0 && getWrap()) {
    const f = foldRows(body, cols);
    shown = f.rows;
    // Lines past the stored cap count once each (their width is unknown).
    hidden = f.hidden + Math.max(0, (r.total ?? body.length) - body.length);
  }
  const show = shown.length;
  const hint = sumHint ?? '';
  const width = r.start !== undefined ? String(r.start + Math.max(0, show - 1)).length : 0;
  if (!r.summary && !show && !hidden && !r.hunks?.length) return null;
  return (
    <Elbow className={r.dim ? 'dim' : err ? 'bad' : ''} bodyRef={bodyRef}>
      {r.summary && (
        <div className="cli-sum">
          {r.wrote ? (
            // The CLI's 'Wrote <b>N</b> lines to <b>path</b>'.
            <>
              Wrote <b>{r.wrote.n}</b> {r.wrote.n === 1 ? 'line' : 'lines'} to <b>{r.wrote.path}</b>
            </>
          ) : (
            <Bolded text={r.summary} bold={r.bold} />
          )}
          {hint && <span className="dim">{hint}</span>}
        </div>
      )}
      {/* Output lines sit in a recessed well (ADR 0026); the summary line stays above it. */}
      {show > 0 && (
        <div className="cli-well">
          {r.wrote && shown.length > 0 && <WrotePreview lines={shown} path={c.arg || r.wrote.path} />}
          {!r.wrote && shown.map((l, i) => (
            <div key={i} className="cli-body-line">
              {r.start !== undefined && <span className="cln" style={{ width: `${Math.max(2, width)}ch` }}>{r.start + i}</span>}
              {l || ' '}
            </div>
          ))}
          {hidden > 0 && !hint && (
            <div className="cli-more">
              {'\u2026'} +{hidden} {hidden === 1 ? 'line' : 'lines'}
            </div>
          )}
        </div>
      )}
      {/* Nothing shown, only a count: a plain dim line, not an empty-looking well. */}
      {show === 0 && hidden > 0 && !hint && (
        <div className="cli-more">
          {'…'} +{hidden} {hidden === 1 ? 'line' : 'lines'}
        </div>
      )}
      {r.hunks && r.hunks.length > 0 && <CliDiff path={c.arg} groups={rowsFromHunks(r.hunks)} limit={expanded ? undefined : 40} />}
    </Elbow>
  );
}

/**
 * A new file's first lines, highlighted for its language as the CLI's Write row shows them (no line numbers).
 * Memoised on the text (its parent builds a new lines array each render); a remount colours from the tokenize
 * cache on its first render.
 */
const WrotePreview = React.memo(
  function WrotePreview({ lines, path }: { lines: string[]; path: string }) {
  const code = lines.join('\n');
  const [toks, setToks] = useState<ThemedToken[][] | null>(() => tokenizeCached(code, langForPath(path)) ?? null);
  useEffect(() => {
    let on = true;
    const lang = langForPath(path);
    if (!lang) return void setToks(null);
    const hit = tokenizeCached(code, lang);
    if (hit !== undefined) return void setToks(hit);
    tokenize(code, lang).then((t) => on && setToks(t), () => {});
    return () => void (on = false);
  }, [code, path]);
  return (
    <div className="cli-wrote">
      {lines.map((l, i) => (
        <div key={i} className="cli-body-line">
          {toks?.[i] ? toks[i].map((t, j) => <span key={j} style={tokenStyle(t)}>{t.content}</span>) : l || ' '}
        </div>
      ))}
    </div>
  );
  },
  (a, b) => a.path === b.path && a.lines.length === b.lines.length && a.lines.every((l, i) => l === b.lines[i]),
);

type GroupItem = ReturnType<typeof groupEntries>[number];
type ViewItem = GroupItem | { kind: 'agents'; calls: ToolCall[]; i: number };
/**
 * Two or more Agent calls in a row draw as one block, as the CLI's parallel-agents row (Swi in 2.1.x) does;
 * a lone agent keeps its own row.
 */
function agentRuns(items: GroupItem[], agents: Map<string, AgentWire>): ViewItem[] {
  const out: ViewItem[] = [];
  let run: ToolCall[] = [];
  let at = 0;
  const flush = () => {
    if (run.length >= 2) out.push({ kind: 'agents', calls: run, i: at });
    else if (run.length === 1) out.push({ kind: 'call', call: run[0] } as GroupItem);
    run = [];
  };
  items.forEach((it, i) => {
    if (it.kind === 'call' && agents.has(it.call.id) && !it.call.rejected) {
      if (!run.length) at = i;
      run.push(it.call);
      return;
    }
    flush();
    out.push(it);
  });
  flush();
  return out;
}

/**
 * The CLI's block for agents launched together: '● N background agents launched (↓ to manage)' when all went
 * to the background, 'Running N agents…' while any runs, 'N agents finished' after; then one tree row per
 * agent ('├─ desc · N tool uses · 12.3k tokens' and its '⎿  Done' / last activity line).
 */
function AgentsBlock({ calls, agents, onOpen }: { calls: ToolCall[]; agents: Map<string, AgentWire>; onOpen: (id: string) => void }) {
  const rows = calls.map((c) => ({ c, a: agents.get(c.id)! })).filter((x) => x.a);
  const unresolved = rows.some((x) => x.c.status === 'running');
  useTick(unresolved);
  const failed = rows.some((x) => x.c.status === 'error' || x.a.status === 'error');
  const types = rows.map((x) => agentLabel(x.a.name));
  const same = types.length > 0 && types.every((t) => t === types[0]);
  const named = same && types[0] !== 'Agent' ? `${types[0]} agents` : 'agents';
  const allAsync = rows.every((x) => x.a.background);
  const n = rows.length;
  return (
    <div className={`cli-tool agents-block${unresolved ? ' active st-running' : ''}${failed ? ' bad' : ''}`}>
      <CallHead label="Agents" lamp={failed ? 'error' : unresolved ? 'working' : 'done'}>
          {!unresolved ? (
            allAsync ? (
              <>
                <b>{n}</b> background agents launched <span className="dim">(↓ to manage)</span>
              </>
            ) : (
              <>
                <b>{n}</b> {named} finished <span className="dim">(ctrl+o to expand)</span>
              </>
            )
          ) : (
            <>
              Running <b>{n}</b> {named}
              {'\u2026'}
            </>
          )}
      </CallHead>
      {rows.map(({ c, a }, i) => {
        const last = i === rows.length - 1;
        const resolved = c.status !== 'running';
        const asyncDone = !!a.background && resolved;
        const label = same ? <b>{a.description || types[i]}</b> : <><b>{types[i]}</b>{a.description && <> ({a.description})</>}</>;
        return (
          <div key={c.id} className={`ab-row${resolved ? '' : ' dim'}`} role="button" tabIndex={0} onClick={() => onOpen(a.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(a.id)}>
            <div>
              <span className="dim">{last ? '\u2514\u2500 ' : '\u251c\u2500 '}</span>
              {label}
              {!asyncDone && (
                <span>
                  {' \u00b7 '}
                  {a.toolUses} tool {a.toolUses === 1 ? 'use' : 'uses'}
                  {a.tokens > 0 && <> {'\u00b7'} {tok(a.tokens)} tokens</>}
                </span>
              )}
            </div>
            {!asyncDone && (
              <div className="dim">
                {last ? '   ' : '\u2502  '}
                {'\u23bf  '}
                {resolved ? 'Done' : a.lastTool || 'Initializing\u2026'}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A click that is really the end of a text selection, or lands on a control, does not toggle a row. */
const plainClick = (e: React.MouseEvent) => !(window.getSelection()?.toString() ?? '') && !(e.target as HTMLElement).closest('a, button, input, textarea');

/** Click / Enter / Space toggles: the props that make a transcript row a toggle. */
function toggleProps(onToggle: (() => void) | undefined, open: boolean) {
  if (!onToggle) return {};
  return {
    role: 'button',
    tabIndex: 0,
    'aria-expanded': open,
    onClick: (e: React.MouseEvent) => plainClick(e) && onToggle(),
    onKeyDown: (e: React.KeyboardEvent) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
        e.preventDefault();
        onToggle();
      }
    },
  };
}

/**
 * The files a shell command changed (its bashEditDiff), each under its own '\u23bf' as the CLI prints
 * them: 'Updated src/x.ts (+2 -1)' and the diff, 40 diff lines unless expanded.
 */
function BashDiffView({ d, expanded }: { d: BashDiff; expanded: boolean }) {
  if (d.note) return <Elbow className="dim">{d.note}</Elbow>;
  // A git step that can move the working tree: the hunks wait behind ctrl+o, under a dim warning.
  const hide = !!d.treeMoved && !expanded;
  return (
    <>
      {d.files.map((f) => {
        return (
          <Elbow key={f.path}>
            <div className="cli-sum">
              {f.verb} <b className="cli-strong">{f.path}</b>{' '}
              <span className="dim">
                (+{f.add} -{f.del})
              </span>
            </div>
            {!hide && <CliDiff dimmed path={f.path} groups={rowsFromHunks(f.hunks)} limit={expanded ? undefined : 40} more={(n) => `… ${n} more ${n === 1 ? 'line' : 'lines'}`} />}
          </Elbow>
        );
      })}
      {hide && d.files.length > 0 && <Elbow className="dim">{BASH_DIFF_TREE_MOVED}</Elbow>}
      {d.more && <Elbow className="dim">{d.more}</Elbow>}
      {d.shared && d.files.length > 0 && <Elbow className="dim">{BASH_DIFF_SHARED}</Elbow>}
    </>
  );
}

/** Context (docs/systems/chat-transcript.md): a step whose result alone added a lot to the context, or a full read
 *  of a file that has not changed since it was last read in full. Sizes are the app's measure (core/ctxsteps.ts). */
const CTX_BIG = 15_000;
const CTX_WASTE = 3_000;
const costly = (c: ToolCall) => (c.ctx ?? 0) >= CTX_BIG || (!!c.reread && (c.ctx ?? 0) >= CTX_WASTE);
function CtxLine({ c, named }: { c: ToolCall; named?: boolean }) {
  const k = `+${Math.max(1, Math.round((c.ctx ?? 0) / 1000))}K`;
  const what = c.reread
    ? `read again in full; unchanged since ${c.reread} ${c.reread === 1 ? 'request' : 'requests'} ago`
    : c.name === 'Read'
      ? 'one read added this much to the context'
      : c.name === 'Bash' || c.name === 'PowerShell'
        ? 'its output went into the context'
        : 'its result went into the context';
  return (
    <Elbow className={`ctx-line${c.reread ? ' waste' : ''}`}>
      <span className="ctx-k">{k}</span>
      {named && <b className="ctx-arg">{(c.arg ?? c.summary).split(/[\\/]/).pop()}</b>}
      <span>{what}</span>
    </Elbow>
  );
}

/**
 * One tool call, as the CLI prints it: '\25cf Update(src/x.ts)' and its '\u23bf' lines. With onToggle a
 * click toggles just this row's full output (the fullscreen CLI's click-to-expand).
 */
export function ToolRow({ c, expanded, open = false, onToggle }: { c: ToolCall; expanded: boolean; open?: boolean; onToggle?: () => void }) {
  const label = c.label ?? toolName(c.name);
  const arg = c.arg ?? c.summary;
  const full = expanded || open;
  return (
    <div className={`cli-tool st-${c.rejected ? 'error' : c.status}${onToggle ? ' cli-click' : ''}${open ? ' cli-open' : ''}`} {...toggleProps(onToggle, open)}>
      <CallHead label={label} arg={arg} lamp={callLamp(c.status, c.rejected)} right={c.ms ? <Ro text={callTime(c.ms)} /> : undefined} />
      <ToolOutput c={c} expanded={full} />
      {c.result?.bashDiff && <BashDiffView d={c.result.bashDiff} expanded={full} />}
      {c.autoAllowed && <Elbow className="dim">Allowed by auto mode</Elbow>}
      {costly(c) && <CtxLine c={c} />}
    </div>
  );
}

/** A call waiting on its permission prompt: its head, then 'Waiting for permission…' (dim). */
function AskingRow({ c }: { c: ToolCall }) {
  const arg = c.arg ?? c.summary;
  return (
    <div className="cli-tool st-asking">
      <CallHead label={c.label ?? toolName(c.name)} arg={arg} lamp="waiting" right={<span className="cli-asking">Waiting for permission{'\u2026'}</span>} />
    </div>
  );
}

/** What a tool call row needs from its pane. */
type CallCtx = {
  expanded: boolean;
  asking?: string;
  agents?: Map<string, AgentWire>;
  onAgent: (id: string) => void;
  runs?: WorkflowRunWire[];
  onRun: (id: string) => void;
};

/** One call as its own row: a sub-agent, a Workflow run, or a plain tool row (hidden while its prompt asks). */
function CallView({ c, ctx, open, onToggle }: { c: ToolCall; ctx: CallCtx; open?: boolean; onToggle?: (id: string) => void }) {
  // The call a permission prompt asks about keeps its row, with the CLI's dim 'Waiting for permission…' under it.
  if (c.id === ctx.asking && c.status === 'running') return <AskingRow c={c} />;
  // Claude Code draws no row for TodoWrite (the task list shows it); only a failed call shows.
  if (c.name === 'TodoWrite' && c.status !== 'error') return null;
  // A plan you sent back or questions you declined print only their '\u23bf' line (the perm entry).
  if (PROMPT_TOOLS.test(c.name) && (c.status === 'error' || c.rejected)) return null;
  const a = ctx.agents?.get(c.id);
  if (a && !c.rejected) return <AgentRow c={c} a={a} expanded={ctx.expanded} onOpen={ctx.onAgent} />;
  // The app's draft tool (ADR 0025): an editable card under its head.
  if (c.draft && c.status !== 'error' && !c.rejected) return <DraftRow c={c as ToolCall & { draft: NonNullable<ToolCall['draft']> }} />;
  const run = c.name === 'Workflow' ? ctx.runs?.find((r) => r.toolUseId === c.id) : undefined;
  if (run) return <WorkflowCallRow c={c} r={run} expanded={ctx.expanded} onRun={ctx.onRun} />;
  // The council tool (/council): like a sub-agent, live from the room, click to open it.
  if (c.name === COUNCIL_TOOL && !c.rejected) return <CouncilCallRow c={c} />;
  return <ToolRow c={c} expanded={ctx.expanded} open={open} onToggle={onToggle ? () => onToggle(c.id) : undefined} />;
}

const runOf = (c: ToolCall, ctx: CallCtx) => (c.name === 'Workflow' ? ctx.runs?.find((r) => r.toolUseId === c.id) : undefined);

/**
 * CallView that re-renders only when its call, its open state or what it reads from ctx changes (the pane
 * rebuilds ctx every render; full-row diffs and agent rows should not redraw on every streamed delta).
 */
const CallItem = React.memo(
  CallView,
  (a, b) =>
    a.c === b.c &&
    a.open === b.open &&
    a.onToggle === b.onToggle &&
    a.ctx.expanded === b.ctx.expanded &&
    (a.ctx.asking === a.c.id) === (b.ctx.asking === b.c.id) &&
    a.ctx.agents?.get(a.c.id) === b.ctx.agents?.get(b.c.id) &&
    runOf(a.c, a.ctx) === runOf(b.c, b.ctx) &&
    a.ctx.onAgent === b.ctx.onAgent &&
    a.ctx.onRun === b.ctx.onRun,
);

/** ' \u00b7 12s' after an active group's summary, once it has run 2 seconds (ticks on its own). */
function GroupElapsed({ since }: { since: number }) {
  useTick(true);
  const ms = Date.now() - since;
  return ms < 2000 ? null : (
    <span className="cli-strip-cell cli-strip-t" aria-hidden="true">
      <Ro text={fmtDuration(ms)} />
    </span>
  );
}

/**
 * A collapsed group as the fullscreen CLI draws it: finished, a dim 'Read 2 files, ran 1 shell command'
 * with no bullet; active, a blinking bullet, present tense, '\u2026', elapsed time and the dim '\u23bf' hint.
 * Click expands it into its calls (each of which toggles on its own).
 */
const GroupRow = React.memo(
  function GroupRow({ g, open, onToggle, rows, onRow, ctx }: { g: Group; open: boolean; onToggle: (g: Group, open: boolean) => void; rows: ReadonlySet<string>; onRow: (id: string) => void; ctx: CallCtx }) {
    if (!g.parts.length && !g.notes.length && !g.failed && !g.cutCmd) return null;
    // The active bullet turns red once a call in it errored (quiet memory saves aside), as the CLI's does.
    const bad = g.active && g.calls.some((c) => c.status === 'error' && c.fold?.kind !== 'memwrite');
    // The strip's lamp (ADR 0026): working while active (error once a call in it failed), else error when its last
    // shell call failed, else done.
    const lamp = g.active ? (bad ? 'error' : 'working') : g.failed ? 'error' : 'done';
    const took = g.calls.reduce((n, c) => n + (c.ms ?? 0), 0);
    const words = segText(g.parts);
    const solo = g.calls.length === 1 && g.cells.length === 1 ? g.calls[0] : undefined;
    const one = solo ? solo.fold?.hint?.replace(/^\$ /, '').split('\n')[0] || solo.arg || solo.summary : undefined;
    const head = (
      <div className={`cli-group${g.active ? ' active' : ''}${bad ? ' bad' : ''}`} {...toggleProps(() => onToggle(g, open), open)} title={words}>
        {/* One recessed strip: lamp, chevron, a cell per kind with its count, the time. The CLI's sentence is its label. */}
        <div className="cli-head cli-strip" aria-label={g.active ? `${words}\u2026` : words}>
          <span className="cli-strip-lead" aria-hidden="true">
            <span className={`hf-lamp ${lamp}`} />
            <Ico n={open ? 'chevron-down' : 'chevron-right'} size={11} />
          </span>
          {g.cells.map((x, i) => (
            <span key={i} className="cli-strip-cell" aria-hidden="true">
              {/* A kind's own lamp only when it differs from the strip's (two equal lamps read as noise). */}
              {x.st && x.st !== lamp && <span className={`hf-lamp ${x.st}`} />}
              <span className="hf-label">{x.k}</span>
              {/* A group of one call says what it ran ('BASH  npm run build'), not '1'. */}
              {one ? <span className="cli-strip-arg">{one}</span> : <span className="hf-ro cli-strip-n">{x.n}</span>}
              {x.add && <span className="cli-plus">{x.add}</span>}
              {x.del && <span className="cli-minus">{x.del}</span>}
            </span>
          ))}
          {g.active && g.since !== undefined ? (
            <GroupElapsed since={g.since} />
          ) : (
            took > 0 && (
              <span className="cli-strip-cell cli-strip-t" aria-hidden="true">
                <Ro text={callTime(took)} />
              </span>
            )
          )}
        </div>
        {/* The CLI's order: the cut command, the notes, the error, then (with no error) the hint. */}
        {g.cutCmd && <Elbow className="dim cli-hint">{g.cutCmd}</Elbow>}
        {g.notes.map((n) => (
          <Elbow key={n} className="dim">{n}</Elbow>
        ))}
        {!open && g.calls.filter(costly).map((c) => <CtxLine key={c.id} c={c} named />)}
        {g.failed?.result && (
          <Elbow className="bad">
            <div className="cli-well">
              <div>{g.failed.result.summary ?? 'Error'}</div>
              {(g.failed.result.body ?? []).slice(0, 3).map((l, i) => (
                <div key={i} className="cli-body-line">{l || ' '}</div>
              ))}
            </div>
          </Elbow>
        )}
        {g.active && g.hint && !g.failed && <Elbow className="dim cli-hint">{g.hint}</Elbow>}
      </div>
    );
    if (!open) return head;
    return (
      <div className="cli-group-open">
        {head}
        {/* The open group's calls hang off a short groove (ADR 0026). */}
        <div className="cli-group-calls">
          {g.calls.map((c) => (
            <CallItem key={c.id} c={c} ctx={ctx} open={rows.has(c.id)} onToggle={onRow} />
          ))}
        </div>
      </div>
    );
  },
  (a, b) =>
    a.open === b.open &&
    a.onToggle === b.onToggle &&
    a.g.active === b.g.active &&
    a.g.since === b.g.since &&
    a.g.hint === b.g.hint &&
    a.g.cutCmd === b.g.cutCmd &&
    a.g.cells === b.g.cells &&
    (!a.open || a.ctx.asking === b.ctx.asking) &&
    a.g.calls.length === b.g.calls.length &&
    a.g.calls.every((c, i) => c === b.g.calls[i]) &&
    (!a.open || a.rows === b.rows) &&
    a.ctx.expanded === b.ctx.expanded &&
    // Open, its calls draw as rows: an agent or a workflow run under one of them changed, or the handlers did.
    (!a.open ||
      (a.ctx.onAgent === b.ctx.onAgent &&
        a.ctx.onRun === b.ctx.onRun &&
        a.onRow === b.onRow &&
        a.g.calls.every((c) => a.ctx.agents?.get(c.id) === b.ctx.agents?.get(c.id) && runOf(c, a.ctx) === runOf(c, b.ctx)))),
);

/**
 * A Workflow call whose run this session knows: the plain row plus the run's live time and tokens on its
 * head, as the CLI prints it. Click opens the run view.
 */
function WorkflowCallRow({ c, r, expanded, onRun }: { c: ToolCall; r: WorkflowRunWire; expanded: boolean; onRun: (id: string) => void }) {
  return (
    <div
      className={`cli-tool wf-call st-${c.rejected ? 'error' : c.status}`}
      role="button"
      tabIndex={0}
      title="Open the run"
      onClick={() => onRun(r.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) {
          e.preventDefault();
          onRun(r.id);
        }
      }}
    >
      <CallHead label={c.label ?? toolName(c.name)} arg={c.arg ?? c.summary} lamp={callLamp(c.status, c.rejected)}>
        <WorkflowCallTail r={r} />
      </CallHead>
      <ToolOutput c={c} expanded={expanded} sumHint={undefined} />
    </div>
  );
}

/** Re-renders only when its entry object changes (the window patches changed entries only). */
/** The turn line's verb (Settings > Words), a leaf so a word change re-renders only it. */
function TurnWord({ seed }: { seed?: string }) {
  return <span className="hf-label">{doneWord(useWords(), seed)}</span>;
}

/** The thinking before a reply, folded to one line ('Thought · 4s' and how it starts); transcript mode (Ctrl+O) starts
 *  with it open. */
function Thought({ text, ms, open: start }: { text: string; ms?: number; open: boolean }) {
  const [open, setOpen] = useState(start);
  const line = useMemo(() => thoughtLine(text.trimStart().split('\n', 1)[0]), [text]);
  return (
    <div className="tx-thought">
      <button className="tx-thought-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Ico n={open ? 'chevron-down' : 'chevron-right'} size={10} />
        <span className="tx-thought-k">Thought{ms && ms >= 1000 ? ` \u00b7 ${fmtDuration(ms)}` : ''}</span>
        {!open && line && <span className="tx-thought-l">{'\u2014'} {line}</span>}
      </button>
      {open && <div className="tx-thought-b">{text}</div>}
    </div>
  );
}

const EntryView = React.memo(function EntryView({
  e,
  busy,
  expanded,
  asking,
  onRewind,
  agents,
  onAgent,
  runs,
  onRun,
  pend,
  tone,
  onQuote,
}: {
  e: Entry;
  busy: boolean;
  /** Turn lines: whether background agents / workflows are going right now. */
  pend?: { agents: boolean; workflows: boolean };
  expanded: boolean;
  /** The call the permission prompt asks about: the prompt shows it, not a row. */
  asking?: string;
  onRewind: (a: RewindAsk) => void;
  /** This session's sub-agents by Task call id (passed only to entries that hold one). */
  agents?: Map<string, AgentWire>;
  onAgent: (id: string) => void;
  /** The workflow runs this entry's Workflow calls launched (passed only to entries that hold one). */
  runs?: WorkflowRunWire[];
  onRun: (id: string) => void;
  /** Studio: a finished turn's last reply ('final') and the replies before it ('mid', dimmed). */
  tone?: 'final' | 'mid';
  /** A passage into the prompt as a quote. */
  onQuote: (text: string) => void;
}) {
  switch (e.kind) {
    case 'user': {
      // During a turn the chips stay visible but greyed: rewinding or forking mid-turn isn't possible.
      const ask = (action: RewindAsk['action']) => () => !busy && e.id !== undefined && onRewind({ entryId: e.id, text: e.text, action });
      const wait = busy ? 'Wait for the turn to finish' : undefined;
      const back = e.uuid && (
        <>
          <button className="chip" aria-disabled={busy} onClick={ask('both')} title={wait ?? 'Put files, the chat or both back to before this message'}>Rewind...</button>
          <button className="chip" aria-disabled={busy} onClick={ask('fork')} title={wait ?? 'A new session from this point'}>Fork</button>
        </>
      );
      // Typed by another session, or by the app for one: its own card, not your prompt.
      const agent = parseAgentMessage(e.text);
      if (agent) return <AgentCommsCard m={agent} text={e.text} eid={e.id} at={e.at} acts={back} />;
      return (
        <div className={`you you-turn${e.steer ? ' steer' : ''}`} data-eid={e.id}>
          {/* The turn's heading (ADR 0026): silkscreen YOU, the send time (Turn times) and a machined rule. */}
          <div className="you-head" aria-hidden="true">
            <span className="hf-label">You</span>
            {e.at && <TimeRo d={e.at} />}
            <span className="hf-rule" />
          </div>
          <div className="you-line">
            <span className="gt" aria-hidden="true">❯</span>
            {e.text === HANDOFF ? <span className="you-text you-app" title={e.text}>{e.text}</span> : <span className="you-text"><LongPrompt text={e.text} /></span>}
          </div>
          {e.images && e.images.length > 0 && (
            <div className="qc-you-imgs">
              {e.images.map((src, i) => <img key={i} src={src} alt={`Image #${i + 1}`} />)}
            </div>
          )}
          <div className="you-meta">
            <span className="hover-only">
              {e.at && <span className="you-hover-at">{hm(e.at)}</span>}
              {back}
              <CopyButton text={() => e.text} title="Copy this message" />
            </span>
            {/* Turn times (View menu, on by default): the send time stays at the row's end; CSS shows it under .cli-times. */}
            {e.at && <span className="you-at">{hm(e.at)}</span>}
          </div>
        </div>
      );
    }
    case 'assistant':
      return (
        <div className={`reply${e.streaming ? ' streaming' : ''}${e.narration ? ' narr' : ''}${tone ? ` reply-${tone}` : ''}`}>
          <span className="bullet" aria-hidden="true">{'\u25cf'}</span>
          <div className="reply-main">
            {e.thought && <Thought text={e.thought} ms={e.thoughtMs} open={expanded} />}
            <Rich text={e.text} streaming={e.streaming} />
            {/* Images the reply names (mockups, screenshots): a card, or a gallery with Pick (ChatImages). */}
            {!e.streaming && <ChatImages text={e.text} />}
          </div>
          {!e.streaming && (
            <span className="reply-acts">
              <button className="chip" title="Quote this reply in the prompt" onClick={() => onQuote(e.text)}>Quote</button>
              <SendToKey text={e.text} />
              <GoalKey text={e.text} />
              <CopyButton text={() => e.text} title="Copy this reply (markdown)" />
            </span>
          )}
        </div>
      );
    case 'tools': {
      // Ctrl+O: every call ungrouped with its full output (grouped rows go through transcriptItems instead).
      const ctx: CallCtx = { expanded, asking, agents, onAgent, runs, onRun };
      return (
        <>
          {e.calls.map((c) => (
            <CallView key={c.id} c={c} ctx={ctx} />
          ))}
        </>
      );
    }
    case 'perm':
      if (e.state !== 'denied' || e.onCall) return null; // pending shows as the prompt; allows add nothing worth a line
      if (e.tool === 'AskUserQuestion')
        return (
          <Elbow className="dim sys">
            <div>User declined to answer questions</div>
            {e.note && <div className="cli-note">{e.note}</div>}
          </Elbow>
        );
      if (e.tool === 'ExitPlanMode')
        return (
          <Elbow className="dim sys">
            <div>User rejected the plan</div>
            {e.note && <div className="cli-note">{e.note}</div>}
          </Elbow>
        );
      return (
        <Elbow className="dim sys">
          User rejected {toolName(e.tool)} {e.summary}
          {e.note && <> - &ldquo;{e.note}&rdquo;</>}
        </Elbow>
      );
    case 'turn': {
      // While anything is still going in the background, the CLI's turn line (sM) says what it waits for, with the
      // counts the line recorded: 'Waiting for 1 background agent and 1 dynamic workflow to finish'.
      const ga = pend?.agents && e.pendingAgents ? e.pendingAgents : 0;
      const gw = pend?.workflows && e.pendingWorkflows ? e.pendingWorkflows : 0;
      if (ga || gw)
        return (
          <div className="turn-sum">
            <span className="bullet" aria-hidden="true">✻</span>
            <span>
              <span className="hf-label">Waiting</span> for
              {ga > 0 && <> <b>{ga}</b> background {ga === 1 ? 'agent' : 'agents'}</>}
              {ga > 0 && gw > 0 && ' and'}
              {gw > 0 && <> <b>{gw}</b> {gw === 1 ? 'dynamic workflow' : 'dynamic workflows'}</>} to finish
            </span>
          </div>
        );
      // '✻ Brewed for 1h 3m 6s · done 5:56 PM', the verb hashed from the line's uuid as the CLI does.
      // ADR 0026: the verb as a silkscreen label and the time as a readout ('BAKED 41s'); the CLI's words are its label.
      return (
        <div className="turn-sum" aria-label={`${turnVerb(e.seed)} for ${e.text}${e.end ? ` · done ${doneAt(e.end)}` : ''}`}>
          <span className="bullet" aria-hidden="true">✻</span>
          <span className="turn-body">
            <TurnWord seed={e.seed} />
            <span className="turn-for"> for </span>
            <Ro text={e.text} />
            {e.end && <span className="turn-done"> {'·'} done {doneAt(e.end)}</span>}
          </span>
        </div>
      );
    }
    case 'error':
      // An API error is Claude Code's own warning-coloured reply line, cut at 1000 characters unless Ctrl+O.
      if (e.api)
        return (
          <div className="reply cli-apierr">
            <span className="bullet" aria-hidden="true">{'\u25cf'}</span>
            <span>{!expanded && e.text.length > 1000 ? `${e.text.slice(0, 1000)}\u2026` : e.text}</span>
          </div>
        );
      return <Elbow className="bad sys">{e.text}</Elbow>;
    case 'info':
      if (e.tone === 'recap')
        return (
          <div className="sys-line recap-line">
            <span className="bullet" aria-hidden="true">※</span>
            <span>
              <b>recap:</b> <i>{e.text}</i>
            </span>
          </div>
        );
      if (e.tone === 'notice' || e.tone === 'warning' || e.tone === 'suggestion')
        return (
          <div className={`sys-line${e.tone === 'notice' ? '' : ` ${e.tone}`}`}>
            <span className="bullet" aria-hidden="true">●</span>
            <span>{e.text}</span>
          </div>
        );
      if (e.tone === 'message')
        return (
          <div className="sys-line peer-line">
            <span className="bullet" aria-hidden="true">❯</span>
            <span>Message from @{e.text} (ctrl+o to expand)</span>
          </div>
        );
      if (e.tone === 'compact')
        return (
          <div className="compact-line">
            <div className="sys-line">
              <span className="bullet" aria-hidden="true">✻</span>
              <span>{e.text} (ctrl+o for history)</span>
            </div>
            {e.sub && <div className="cli-compact-sub">{e.sub}</div>}
          </div>
        );
      // Attachment lines ('⎿ Loaded CLAUDE.md'), bold paths and counts.
      if (e.tone === 'attach')
        return (
          <Elbow className="dim sys">
            <Bolded text={e.text} bold={e.bold} />
          </Elbow>
        );
      // 'Recalled 2 memories': dim, indented under the bullet column, no elbow.
      if (e.tone === 'recall')
        return (
          <div className="sys-line cli-recall">
            <span className="bullet" aria-hidden="true" />
            <span>
              <Bolded text={e.text} bold={e.bold} />
            </span>
          </div>
        );
      // 'Saved 2 memories' (dim bullet) and 'All background agents stopped' (red bullet, dim text).
      if (e.tone === 'saved' || e.tone === 'killed')
        return (
          <div className={`sys-line cli-${e.tone}`}>
            <span className="bullet" aria-hidden="true">●</span>
            <span>{e.text}</span>
          </div>
        );
      return <Elbow className="dim sys">{e.text}</Elbow>;
    case 'cmd':
      return (
        <div className="sc-out" data-eid={e.id}>
          {e.cmd && (
            <div className="you sc-you">
              <div className="you-line">
                <span className="gt" aria-hidden="true">❯</span>
                <span className="you-text">{e.cmd}</span>
              </div>
            </div>
          )}
          <Elbow className="sc-print">
            {e.ctx ? <ContextGridView c={e.ctx} /> : <Rich text={e.text} />}
          </Elbow>
        </div>
      );
    case 'shell':
      return <ShellEntry e={e} expanded={expanded} />;
  }
});

/** A '!' command, as the CLI prints it: '! cmd' on the prompt's block, then its output under '\u23bf'. */
function ShellEntry({ e, expanded }: { e: Extract<Entry, { kind: 'shell' }>; expanded: boolean }) {
  const out = e.out.trimEnd() ? e.out.trimEnd().split('\n') : [];
  const err = e.err.trimEnd() ? e.err.trimEnd().split('\n') : [];
  const rows: [string, boolean][] = [...out.map((l): [string, boolean] => [l, false]), ...err.map((l): [string, boolean] => [l, true])];
  const MAX = 10;
  const shown = expanded ? rows : rows.slice(0, MAX);
  const hidden = rows.length - shown.length;
  return (
    <div className="qc-shell-entry" data-eid={e.id}>
      <div className="you qc-shell-you">
        <div className="you-line">
          <span className="gt" aria-hidden="true">!</span>
          <span className="you-text">{e.cmd}</span>
        </div>
      </div>
      <Elbow className={!rows.length ? 'dim' : ''}>
        {!rows.length ? (
          e.running ? <div>Running{'\u2026'}</div> : <div>(No output)</div>
        ) : (
          <>
            {shown.map(([l, bad], i) => (
              <div key={i} className={`cli-body-line${bad ? ' qc-shell-err' : ''}`}>{l || ' '}</div>
            ))}
            {hidden > 0 && <div className="cli-more">{'\u2026'} +{hidden} {hidden === 1 ? 'line' : 'lines'}</div>}
          </>
        )}
      </Elbow>
    </div>
  );
}

/**
 * A very long prompt as the CLI shows it (JCn / b in 2.1.x): over 10,000 characters, the first and last
 * 2,500 with a rule titled '(N lines hidden)' between them.
 */
function LongPrompt({ text }: { text: string }) {
  if (text.length <= 10_000) return <>{text}</>;
  const head = text.slice(0, 2500);
  const tail = text.slice(-2500);
  const nl = (x: string) => x.split('\n').length - 1;
  const hidden = Math.max(0, nl(text.slice(head.length)) - nl(tail));
  return (
    <>
      {head}
      <span className="long-rule" aria-label={`${hidden} lines hidden`}>
        <span className="long-rule-title">({hidden} {hidden === 1 ? 'line' : 'lines'} hidden)</span>
      </span>
      {tail}
    </>
  );
}

/**
 * A shell call at work, as the CLI prints it (xRe): 'Running… (12s · timeout 2m)', and under a foreground one
 * the dim '(ctrl+b to run in background)'.
 */
function RunningLine({ c }: { c: ToolCall }) {
  useTick(true);
  const at = new Date(c.at).getTime();
  const sec = Math.max(0, Math.floor((Date.now() - at) / 1000));
  const t = c.timeoutMs ?? 0;
  const timeout = t ? (t % 60_000 === 0 ? `${t / 60_000}m` : t < 60_000 && t % 1000 === 0 ? `${t / 1000}s` : cliDuration(t)) : '';
  return (
    <>
      <Elbow className="dim">
        Running{'\u2026'} ({cliDuration(sec * 1000)}
        {timeout && <> {'\u00b7'} timeout {timeout}</>})
      </Elbow>
      <div className="cli-bg-hint dim">(ctrl+b to run in background)</div>
    </>
  );
}

/**
 * The activity mark (ADR 0046) and the CLI's gerund
 * while Claude works: '<mark> Pondering… (12s · ↓ 1.2k tokens · thinking with high effort)'. Drawn by `Working`.
 */

/** The spinner's thinking word (Xn in 2.1.x), with the effort suffix (' with high effort') while thinking. */
function thinkingWord(at?: number, effort?: string): string {
  if (!at) return '';
  const ms = Date.now() - at;
  const w = ms >= 45_000 ? 'deep in thought' : ms >= 30_000 ? 'thinking some more' : ms >= 20_000 ? 'thinking more' : ms >= 10_000 ? 'still thinking' : 'thinking';
  return effort ? `${w} with ${effort} effort` : w;
}
/** The CLI's retry row (Rlr), in place of the spinner while an API request is retried. */
function RetryLine({ r }: { r: RetryState }) {
  const left = r.retryAt ? Math.max(0, Math.ceil((r.retryAt - Date.now()) / 1000)) * 1000 : 0;
  const wait = left >= 300_000 ? `${Math.round(left / 60_000)}m` : cliDuration(left);
  const max = r.maxAttempts ?? 10;
  const mark = (cls: string) => <span className={`star ${cls}`} aria-hidden="true"><Ico n="warn" /></span>;
  if (r.kind === 'stalled')
    return <div className="working-line" role="status">{mark('st-error')}<span className="st-error">Waiting for API response</span><span className="dim"> {'\u00b7'} will retry in {wait} {'\u00b7'} check your network</span></div>;
  if (r.kind === 'auto_mode_unavailable')
    return <div className="working-line" role="status">{mark('st-error')}<span className="st-error">Auto mode check unavailable</span><span className="dim"> {'\u00b7'} next try in {wait} {'\u00b7'} attempt {r.attempt}/{max} {'\u00b7'} esc to interrupt</span></div>;
  if (r.kind === 'low_priority_waiting')
    return <div className="working-line" role="status">{mark('st-warn')}<span className="st-warn">{r.error ?? ''}</span><span className="dim"> {'\u00b7'} next try in {wait} {'\u00b7'} attempt {r.attempt} {'\u00b7'} esc to interrupt</span></div>;
  // No first byte yet (SDK no_response): the CLI's own line and its proxy hint.
  if (r.noResponse) {
    const last = r.attempt >= max;
    return (
      <div className="working-line retry-nr" role="status">
        <div>
          {mark('st-error')}
          <span className="st-error">No response from the API after {cliDuration(r.noResponse.waitedMs)}</span>
          <span className="dim">{last ? ` · retrying once, waiting up to ${cliDuration(r.noResponse.retryWaitMs)}` : ` · retrying, waiting up to ${cliDuration(r.noResponse.retryWaitMs)} · attempt ${r.attempt}/${max}`}</span>
        </div>
        <div className="dim">A proxy or gateway that buffers streaming responses can cause this {'·'} set CLAUDE_STREAM_FIRST_BYTE_TIMEOUT_MS to change the first wait</div>
      </div>
    );
  }
  const late = r.attempt >= Math.min(3, max) || r.kind === 'rate_limit';
  const word = !late ? 'API error' : r.kind === 'rate_limit' ? `${(r.error || 'usage limit').charAt(0).toUpperCase()}${(r.error || 'usage limit').slice(1)} reached` : r.error || 'API error';
  return (
    <div className="working-line" role="status">
      {mark('st-error')}
      <span className="st-error ellipsis">{word}</span>
      <span className="dim"> {'\u00b7'} Retrying in {wait} {'\u00b7'} attempt {r.attempt}/{max}</span>
    </div>
  );
}
export const Working = React.memo(function Working({
  from,
  tokens,
  where,
  thinkingAt,
  thoughtMs,
  thinkingPreview,
  verb: taskWord,
  effort,
  dir,
  retry,
  compacting,
  wrapup,
}: {
  from?: number;
  tokens: number;
  where?: string;
  thinkingAt?: number;
  thoughtMs?: number;
  /** What it is thinking about right now, one line, at the end of the row. */
  thinkingPreview?: string;
  /** The in-progress task's activeForm (else subject); undefined for the turn's random verb. */
  verb?: string;
  /** The effort the turn runs at, for 'thinking with high effort'. */
  effort?: string;
  /** 'up' while the request is sent, 'down' while the reply streams (the arrow before the tokens). */
  dir?: 'up' | 'down';
  retry?: RetryState;
  compacting?: boolean;
  /** The wrap-up's step (LaneSummary.wrapup): what every other surface says too. */
  wrapup?: string;
}) {
  useTick(true, 250);
  const w = useWords();
  // 'thought for Ns' once a thinking block ends: after at least 2 s of 'thinking', for 2 s, then gone (the CLI's qe()).
  const thought = useRef<{ ms?: number; at: number }>({ at: 0 });
  if (thoughtMs !== thought.current.ms) thought.current = { ms: thoughtMs, at: Date.now() };
  if (retry) return <RetryLine r={retry} />;
  const now = Date.now();
  const ms = now - (from ?? now);
  const sec = Math.max(0, Math.floor(ms / 1000));
  const time = fmtDuration(sec * 1000);
  // One verb per turn, as in the CLI.
  const seed = Math.floor((from ?? 0) / 1000);
  const verb = wrapup ?? (compacting ? 'Compacting conversation' : taskWord ?? spinnerWord(w, seed));
  // With a line of the thinking after it, the effort is its own piece: a narrow pane drops it for the line.
  const preview = thinkingAt ? thinkingPreview : undefined;
  let think = thinkingWord(thinkingAt, preview ? undefined : effort);
  if (!think && thoughtMs && thought.current.ms === thoughtMs) {
    const hold = Math.max(0, 2000 - thoughtMs);
    const since = now - thought.current.at;
    think = since < hold ? (effort ? `thinking with ${effort} effort` : 'thinking') : since < hold + 2000 ? `thought for ${Math.max(1, Math.round(thoughtMs / 1000))}s` : '';
  }
  // The CLI hides the brackets until there is something to say: tokens, thinking, compaction, or past 16 s.
  const bracket = !!think || !!compacting || tokens > 0 || ms > 16_000 || !!where;
  return (
    <div className="working-line" role="status" aria-label={`${verb}, ${time}`}>
      <span className="star" aria-hidden="true"><ActivityMark /></span>
      <span className="verb">{verb}{'\u2026'}</span>
      {/* The CLI's own line, unthemed (ADR 0001): HiFi leaves transcript text as the terminal draws it. */}
      {/* ADR 0026: no brackets; the time and tokens are readouts in the secondary ink. */}
      {bracket && (
        <span className="dim">
          <Ro text={time} />
          {tokens > 0 && <> <span className="wl-sep">{'·'}</span> {dir === 'up' ? '↑' : '↓'} <Ro text={tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens)} /> tokens</>}
          {think && <> <span className="wl-sep">{'·'}</span> {think}{preview && effort && <span className="wl-eff"> with {effort} effort</span>}</>}
          {where && <> <span className="wl-sep">{'·'}</span> in {where}</>}
        </span>
      )}
      {preview && <span className="wl-think" title={preview} aria-hidden="true">{preview}</span>}
    </div>
  );
});

/** Where a recap bit ends ('now waiting on you: Edit', 'finished'): the lamp state it gets. */
const RECAP_STATE: [RegExp, LaneStatus][] = [[/waiting on you/, 'waiting'], [/still working/, 'working'], [/stopped with an error/, 'error'], [/^finished$/, 'done']];
/**
 * 'Since you left' between machined rules: the label, then main's recap bits ('1 turn', '2 commands', 'now waiting
 * on you: Edit') with their numbers as readouts and the closing state behind a lamp. The text itself is main's
 * (recapOf), unchanged.
 */
function RecapLine({ text }: { text: string }) {
  const bits = text.split(' · ');
  return (
    <div className="recap" data-recap>
      <span className="hf-rule" />
      <span className="recap-body">
        <span className="hf-label">Since you left</span>
        {bits.map((b, i) => {
          const st = RECAP_STATE.find(([re]) => re.test(b))?.[1];
          const n = /^(\d+) (.*)$/.exec(b);
          return (
            <React.Fragment key={i}>
              <span className="recap-sep" aria-hidden="true">{'·'}</span>
              {st ? (
                <span className={`recap-st ${st}`}>
                  <span className={`hf-lamp ${st}`} aria-hidden="true" />
                  {b.replace(/^now /, '')}
                </span>
              ) : n ? (
                <span>
                  <Ro className="recap-n" text={n[1]} /> {n[2]}
                </span>
              ) : (
                <span>{b}</span>
              )}
            </React.Fragment>
          );
        })}
      </span>
      <span className="hf-rule" />
    </div>
  );
}

export const NO_CAP = { from: 0, hidden: 0 };
/** Tail-first mount (Transcript): rows mounted in the first frame, and the jump in row count that triggers it. */
const TAIL_FIRST = 60;
const TAIL_JUMP = 150;

/**
 * The pane's transcript rows (the fullscreen CLI's layout, or every entry under Ctrl+O), as one memoised
 * component: the pane's own state (scroll fades, the sticky prompt, hints, the footer) and the prompt's typing
 * never re-render it, only a change to the entries or to what the rows read. Renders a fragment: the rows stay
 * direct children of the scroller (measure, jump, search and the content-visibility rules rely on that).
 */
export const Transcript = React.memo(function Transcript({
  entries,
  busy,
  expanded,
  recap,
  recapAt,
  unseenAt,
  unseenN,
  tmCap,
  asking,
  agentsById,
  runsByTool,
  openRows,
  toggleRow,
  toggleGroup,
  rewind,
  quote,
  openAgent,
  openRun,
  pend,
  onFill,
}: {
  entries: Entry[];
  busy: boolean;
  expanded: boolean;
  recap?: WireState['recap'];
  /** The entry the 'Since you left' line goes before (-1 none). */
  recapAt: number;
  /** The first entry since you scrolled up (-1 none) and how many messages came since. */
  unseenAt: number;
  unseenN: number;
  tmCap: { from: number; hidden: number };
  /** The call a permission prompt asks about. */
  asking?: string;
  agentsById: Map<string, AgentWire>;
  runsByTool: Map<string, WorkflowRunWire[]>;
  openRows: ReadonlySet<string>;
  toggleRow: (id: string) => void;
  toggleGroup: (g: Group, open: boolean) => void;
  rewind: (a: RewindAsk) => void;
  quote: (text: string) => void;
  openAgent: (id: string) => void;
  openRun: (id: string) => void;
  pend: { agents: boolean; workflows: boolean };
  /** The rows above a tail-first mount are in (the pane re-pins to the bottom and watches the new prompt rows). */
  onFill: () => void;
}) {
  /** The transcript as the fullscreen CLI lays it out (collapsed groups); Ctrl+O shows the entries ungrouped instead. */
  const items = useMemo(() => (expanded ? undefined : agentRuns(groupEntries(entries, busy, recapAt), agentsById)), [entries, busy, expanded, recapAt, agentsById]);
  /** The item the 'Since you left' line goes before: the first at or after the recap's entry. */
  const recapItem = useMemo(() => (!items || recapAt < 0 ? -1 : items.findIndex((it) => it.i >= recapAt)), [items, recapAt]);
  const unseenItem = useMemo(() => (!items || unseenAt < 0 ? -1 : items.findIndex((it) => it.i >= unseenAt)), [items, unseenAt]);
  // Tail first: when a big batch of rows lands at once (a resume, a first show), this frame mounts only the
  // last TAIL_FIRST rows, the ones on screen, and the rest mount on the next task. Scroll anchoring keeps the
  // bottom where it is while the rows above fill in.
  // Studio (designs E2 + E3, 2026-11-27): in each finished turn the last reply is the result (a lit RESULT rule with the
  // turn's time and tool count goes before it) and the replies before it dim.
  const turns = useMemo(() => {
    const final = new Map<number, { took: string; tools: number }>();
    const mid = new Set<number>();
    if (!items) return { final, mid };
    let tools = 0;
    let said: number[] = [];
    items.forEach((it, k) => {
      if (it.kind === 'agents' || it.kind === 'group') tools += it.calls.length;
      else if (it.kind === 'call') tools++;
      else if ('e' in it && it.e) {
        const e = it.e;
        if (e.kind === 'user') (tools = 0), (said = []);
        else if (e.kind === 'assistant' && !e.streaming) said.push(k);
        else if (e.kind === 'turn') {
          const last = said.pop();
          if (last !== undefined) {
            final.set(last, { took: e.text, tools });
            said.forEach((x) => mid.add(x));
          }
          tools = 0;
          said = [];
        }
      }
    });
    return { final, mid };
  }, [items]);
  const count = items ? items.length : entries.length;
  const [tail, setTail] = useState({ n: 0, skip: 0 });
  let skip = tail.skip;
  if (count !== tail.n) {
    skip = count - tail.n > TAIL_JUMP ? count - TAIL_FIRST : 0;
    setTail({ n: count, skip });
  }
  useEffect(() => {
    if (!tail.skip) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const f = requestAnimationFrame(() => (t = setTimeout(() => setTail((x) => (x.skip ? { ...x, skip: 0 } : x)), 0)));
    return () => {
      cancelAnimationFrame(f);
      if (t) clearTimeout(t);
    };
  }, [tail]);
  const filling = useRef(false);
  useLayoutEffect(() => {
    if (skip) filling.current = true;
    else if (filling.current) {
      filling.current = false;
      onFill();
    }
  }, [skip]);
  /** These calls' workflow runs, if any. */
  const runsFor = (calls: ToolCall[]) => {
    const rs = calls.flatMap((c) => runsByTool.get(c.id) ?? []);
    return rs.length ? rs : undefined;
  };
  const groupOpen = (g: Group) => g.calls.some((c) => openRows.has(`g:${c.id}`));
  const unseenRule = <div className="unseen-rule" aria-label={`${unseenN} new messages`}><span className="unseen-rule-title">{unseenN} new {unseenN === 1 ? 'message' : 'messages'}</span></div>;
  const recapLine = recap && <RecapLine text={recap.text} />;
  if (!expanded && items)
    return (
      <>
        {items.map((it, k) => {
          if (k < skip) return null;
          let row: React.ReactNode;
          let key: string;
          if (it.kind === 'group') {
            key = `g:${it.key}`;
            const ctx: CallCtx = { expanded: false, asking, agents: agentsById, onAgent: openAgent, runs: runsFor(it.calls), onRun: openRun };
            row = <GroupRow g={it} open={groupOpen(it)} onToggle={toggleGroup} rows={openRows} onRow={toggleRow} ctx={ctx} />;
          } else if (it.kind === 'agents') {
            key = `a:${it.calls[0].id}`;
            row = <AgentsBlock calls={it.calls} agents={agentsById} onOpen={openAgent} />;
          } else if (it.kind === 'call') {
            const c = it.call;
            key = c.id;
            const ctx: CallCtx = { expanded: false, asking, agents: agentsById.has(c.id) ? agentsById : undefined, onAgent: openAgent, runs: c.name === 'Workflow' ? runsFor([c]) : undefined, onRun: openRun };
            row = <CallItem c={c} ctx={ctx} open={openRows.has(c.id)} onToggle={toggleRow} />;
          } else {
            key = String(it.e.id ?? `i${it.i}`);
            const fin = turns.final.get(k);
            row = <EntryView e={it.e} busy={busy} expanded={false} onRewind={rewind} onQuote={quote} onAgent={openAgent} onRun={openRun} pend={it.e.kind === 'turn' ? pend : undefined} tone={fin ? 'final' : turns.mid.has(k) ? 'mid' : undefined} />;
            if (fin)
              row = (
                <>
                  <div className="st-result" aria-hidden="true">
                    <span className="st-result-k">Result</span>
                    <span className="st-result-rule" />
                    <span className="hf-label">took</span>
                    <Ro text={fin.took} />
                    {fin.tools > 0 && (
                      <>
                        <span className="hf-label">tools</span>
                        <Ro text={String(fin.tools)} />
                      </>
                    )}
                  </div>
                  {row}
                </>
              );
          }
          return (
            <React.Fragment key={key}>
              {k === recapItem && recapLine}
              {k === unseenItem && unseenRule}
              {row}
            </React.Fragment>
          );
        })}
      </>
    );
  return (
    <>
      {entries.map((e, i) => {
        if (!e || i < tmCap.from || i < skip) return null;
        return (
          <React.Fragment key={e.id ?? `i${i}`}>
            {i === tmCap.from && tmCap.hidden > 0 && (
              <div className="unseen-rule tm-cap">
                <span className="unseen-rule-title">
                  ctrl+e to show <b>{tmCap.hidden}</b> previous messages
                </span>
              </div>
            )}
            {recap && e.id === recap.fromId && recapLine}
            {i === unseenAt && unseenRule}
            <EntryView
              e={e}
              busy={busy}
              expanded={expanded}
              asking={e.kind === 'tools' ? asking : undefined}
              onRewind={rewind}
              onQuote={quote}
              agents={e.kind === 'tools' && e.calls.some((c) => agentsById.has(c.id)) ? agentsById : undefined}
              onAgent={openAgent}
              runs={e.kind === 'tools' && e.calls.some((c) => c.name === 'Workflow') ? runsFor(e.calls) : undefined}
              onRun={openRun}
              pend={e.kind === 'turn' ? pend : undefined}
            />
          </React.Fragment>
        );
      })}
    </>
  );
});
