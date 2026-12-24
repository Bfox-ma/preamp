/*
 * Goals in the window (docs/systems/orchestration.md, Goals): setting one (`GoalDialog`, one per window, from Goal on a
 * reply or + Set goal), its card over the Lead's chat and in the Orchestration view (`GoalCard`: running, a plan to
 * approve, a question, ready for review), its mark in the rail (`GoalMark`), and the project's standards (`Standards`).
 */
import React, { useContext, useEffect, useId, useRef, useState } from 'react';
import type { LaneSummary, LanesWire } from '../../main/index';
import { clampRounds, DEFAULT_ROUNDS, extractGoalFromText, type Goal, GOAL_WORD, type GoalCriterion, MAX_CRITERIA, MAX_ROUNDS, MAX_STANDARDS, metOf, STANDARD_CAP } from '../../core/goal';
import { CHANGE_EVENT } from './common';
import { DraftLane } from './Draft';
import { Ico } from './icons';
import { focusSession } from './instant';
import { Rich } from './Rich';
import { engineName, Lamp, useGoals, useLanesPick, useOpenLanes } from './Team';
import { Modal, ModalClose } from './ui';

// ---------------------------------------------------------------- standards

type StandardsOf = { root: string; standards: string[]; check?: string };
const STD_EVENT = 'quill:standards';
/** The standards of a session's project; every list of the same project follows a save. */
function useStandards(laneId: string) {
  const [at, setAt] = useState<StandardsOf | null>();
  const [err, setErr] = useState('');
  useEffect(() => {
    let on = true;
    setAt(undefined);
    window.quill.projectStandards(laneId).then((x) => on && setAt(x), () => on && setAt(null));
    const hear = (e: Event) => {
      const d = (e as CustomEvent<{ root: string; standards: string[] }>).detail;
      setAt((x) => (x && x.root === d.root ? { ...x, standards: d.standards } : x));
    };
    window.addEventListener(STD_EVENT, hear);
    return () => ((on = false), window.removeEventListener(STD_EVENT, hear));
  }, [laneId]);
  const save = async (standards: string[]): Promise<boolean> => {
    if (!at) return false;
    const r = await window.quill.setProjectStandards(at.root, standards);
    setErr(r.ok ? '' : r.error ?? 'Could not save it.');
    if (r.ok) window.dispatchEvent(new CustomEvent(STD_EVENT, { detail: { root: at.root, standards: r.standards ?? [] } }));
    return r.ok;
  };
  return { at, err, save };
}

/** The input a new standard is typed in: Enter saves it, Esc gives up. */
function StandardInput({ at, save, first = '', onDone, focus }: { at: StandardsOf; save: (s: string[]) => Promise<boolean>; first?: string; onDone?: (saved: boolean) => void; focus?: boolean }) {
  const [text, setText] = useState(first);
  const full = at.standards.length >= MAX_STANDARDS;
  const add = async () => {
    const t = text.trim();
    if (!t || full) return;
    if (await save([...at.standards, t])) (setText(''), onDone?.(true));
  };
  return (
    <input
      className="std-in"
      autoFocus={focus}
      value={text}
      maxLength={STANDARD_CAP}
      disabled={full}
      aria-label="New project standard"
      placeholder={full ? `${MAX_STANDARDS} is the most: remove one first` : '+ Add project standard...'}
      onChange={(e) => setText(e.currentTarget.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.preventDefault(), void add());
        else if (e.key === 'Escape') (e.preventDefault(), setText(''), onDone ? onDone(false) : e.currentTarget.blur());
      }}
    />
  );
}

/** What every agent in the project is held to: kept in the repo's .claude/project.json. */
export function Standards({ laneId, open: start = false }: { laneId: string; open?: boolean }) {
  const { at, err, save } = useStandards(laneId);
  const [open, setOpen] = useState(start);
  const body = useId();
  if (!at) return null;
  const n = at.standards.length;
  return (
    <div className="std">
      <button className="team-note-h" aria-expanded={open} aria-controls={body} title={`${at.root}\nKept in .claude/project.json`} onClick={() => setOpen(!open)}>
        <span className="dn-label">Standards ({n}/{MAX_STANDARDS})</span>
        <span className="team-note-n">{open ? 'hide' : n ? 'show' : 'add'}</span>
      </button>
      {open && (
        <div id={body}>
          {n > 0 && (
            <ul className="std-list">
              {at.standards.map((s) => (
                <li key={s}>
                  <span>{s}</span>
                  <button className="df-x" aria-label={`Remove the standard: ${s}`} title="Remove it" onClick={() => void save(at.standards.filter((x) => x !== s))}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <StandardInput at={at} save={save} />
          {err && <p className="goal-err" role="alert">{err}</p>}
          <p className="std-note">Shared across Antigravity, Claude, and Codex; enforced during Goal reviews.</p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- setting a goal

type GoalAsk = { leadId?: string; objective: string; criteria: string[]; /** Read from a plan you have seen: no second look at it. */ locked: boolean };
const GOAL_EVENT = 'quill:goal';
/** Open the dialog: for a session, filled in from a reply's text if given. */
export function openGoal(leadId?: string, text?: string) {
  const read = text ? extractGoalFromText(text) : undefined;
  window.dispatchEvent(new CustomEvent<GoalAsk>(GOAL_EVENT, { detail: { leadId, objective: read?.objective ?? '', criteria: read?.criteria ?? [], locked: !!read?.criteria.length } }));
}
/** May lead a goal: no worker, nothing followed read-only, no unfinished goal of its own. */
const canLead = (l: LaneSummary, goals: Goal[]) => !l.orchestratorId && !l.following && !goals.some((g) => g.leadId === l.id && g.status !== 'ready');

/** 'Goal' on a reply: its plan becomes the goal. */
export function GoalKey({ text }: { text: string }) {
  const laneId = useContext(DraftLane);
  const goals = useGoals();
  const on = useLanesPick((lanes) => lanes.some((l) => l.id === laneId && canLead(l, goals)));
  if (!on) return null;
  return <button className="chip" aria-haspopup="dialog" title="Make this the goal: a session owns it end to end and reports back when it is verified" onClick={() => openGoal(laneId, text)}>Goal</button>;
}
export function SetGoalKey({ laneId }: { laneId?: string }) {
  const goals = useGoals();
  const on = useLanesPick((lanes) => lanes.some((l) => (!laneId || l.id === laneId) && canLead(l, goals)));
  return on ? <button className="df-x" aria-haspopup="dialog" title="Set an objective for a session to own: it starts workers, reviews them and hands you a verified result" onClick={() => openGoal(laneId)}>+ Set Goal</button> : null;
}

export function GoalHost() {
  const [ask, setAsk] = useState<GoalAsk>();
  useEffect(() => {
    const open = (e: Event) => setAsk((e as CustomEvent<GoalAsk>).detail);
    window.addEventListener(GOAL_EVENT, open);
    return () => window.removeEventListener(GOAL_EVENT, open);
  }, []);
  return ask ? <GoalDialog ask={ask} onClose={() => setAsk(undefined)} /> : null;
}

const Switch = ({ on, label, note, set }: { on: boolean; label: string; note?: React.ReactNode; set: (on: boolean) => void }) => (
  <button className="goal-switch" role="switch" aria-checked={on} onClick={() => set(!on)}>
    <span className="goal-switch-l">{label}{note && <small>{note}</small>}</span>
    <span className={`df-onoff${on ? ' df-on' : ''}`}>{on ? 'on' : 'off'}<span className={`hf-lamp ${on ? 'lit' : 'off'}`} /></span>
  </button>
);

function GoalDialog({ ask, onClose }: { ask: GoalAsk; onClose: () => void }) {
  const lanes = useOpenLanes();
  const goals = useGoals();
  const can = lanes.filter((l) => canLead(l, goals));
  const [lead, setLead] = useState(() => (can.some((l) => l.id === ask.leadId) ? ask.leadId : can[0]?.id));
  const [objective, setObjective] = useState(ask.objective);
  const key = useRef(0);
  const [rows, setRows] = useState(() => (ask.criteria.length ? ask.criteria : ['']).map((text) => ({ id: ++key.current, text })));
  const [check, setCheck] = useState(true);
  const [plan, setPlan] = useState(!ask.locked);
  const [rounds, setRounds] = useState(DEFAULT_ROUNDS);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const { at } = useStandards(lead ?? '');
  const list = useRef<HTMLDivElement>(null);
  const focusRow = (i: number) => requestAnimationFrame(() => list.current?.querySelectorAll<HTMLElement>('textarea')[i]?.focus());
  const add = (after: number) => {
    if (rows.length >= MAX_CRITERIA) return;
    setRows([...rows.slice(0, after + 1), { id: ++key.current, text: '' }, ...rows.slice(after + 1)]);
    focusRow(after + 1);
  };
  const drop = (i: number) => (setRows(rows.length > 1 ? rows.filter((_, k) => k !== i) : [{ id: ++key.current, text: '' }]), focusRow(Math.max(0, i - 1)));
  const criteria = rows.map((r) => r.text.trim()).filter(Boolean);
  const ready = !!lead && !!objective.trim() && criteria.length > 0 && !busy;
  const start = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const no = await window.quill.startGoal(lead!, { objective, criteria, planGate: plan, requireCheck: check, maxRounds: rounds });
      if (no) return setErr(no);
      onClose();
      focusSession(lead!);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal label="Set a goal" className="goal-dlg" busy={busy} onClose={onClose}>
      <div className="modal-head"><h2>Set a goal</h2><ModalClose onClose={onClose} disabled={busy} /></div>
      <form onSubmit={(e) => (e.preventDefault(), void start())} onKeyDown={(e) => e.key === 'Enter' && e.ctrlKey && (e.preventDefault(), void start())}>
        <span className="dn-label" id="goal-lead">Lead</span>
        <div className="goal-leads" role="radiogroup" aria-labelledby="goal-lead">
          {can.map((l) => (
            <button type="button" key={l.id} className="orc-pill" role="radio" aria-checked={l.id === lead} aria-pressed={l.id === lead} onClick={() => setLead(l.id)}>
              <Lamp l={l} />{l.name}<span className="team-eng">{engineName(l)}</span>
            </button>
          ))}
          {!can.length && <span className="goal-dim">No open session can lead: each is a worker, read-only, or leads a goal already.</span>}
        </div>
        <label className="goal-field">
          <span className="dn-label">Objective</span>
          <textarea data-autofocus rows={1} maxLength={200} value={objective} placeholder="What is true when this is done" onChange={(e) => setObjective(e.currentTarget.value.replace(/\n/g, ' '))} />
        </label>
        <span className="dn-label">Acceptance criteria ({criteria.length})</span>
        <div className="goal-crits" ref={list}>
          {rows.map((r, i) => (
            <div className="goal-crit-in" key={r.id}>
              <span aria-hidden="true">{i + 1}</span>
              <textarea
                rows={1}
                maxLength={300}
                value={r.text}
                aria-label={`Criterion ${i + 1}`}
                placeholder="Something that can be checked"
                onChange={(e) => {
                  const text = e.currentTarget.value.replace(/\n/g, ' ');
                  setRows(rows.map((x) => (x === r ? { ...x, text } : x)));
                }}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.ctrlKey) return;
                  if (e.key === 'Enter') (e.preventDefault(), add(i));
                  else if (e.key === 'Backspace' && !r.text && rows.length > 1) (e.preventDefault(), drop(i));
                }}
              />
              <button type="button" className="df-x" aria-label={`Remove criterion ${i + 1}`} title="Remove it" onClick={() => drop(i)}>Remove</button>
            </div>
          ))}
          {rows.length < MAX_CRITERIA && <button type="button" className="df-x" onClick={() => add(rows.length - 1)}>+ Add criterion</button>}
        </div>
        <div className="goal-opts">
          <Switch on={check} set={setCheck} label="Require project check" note={at?.check ? <code>{at.check}</code> : at === undefined ? undefined : 'This project has no check, so none runs'} />
          <Switch on={plan} set={setPlan} label="Check plan once before executing" note={plan ? 'You approve the plan, then it carries on alone' : 'It starts right away'} />
          <div className="goal-switch">
            <span className="goal-switch-l">Max review rounds<small>How often the Lead may send work back</small></span>
            <span className="goal-step" role="group" aria-label="Max review rounds">
              <button type="button" className="df-x" aria-label="Fewer" disabled={rounds <= 1} onClick={() => setRounds(clampRounds(rounds - 1))}>{'\u2013'}</button>
              <output>{rounds}</output>
              <button type="button" className="df-x" aria-label="More" disabled={rounds >= MAX_ROUNDS} onClick={() => setRounds(clampRounds(rounds + 1))}>+</button>
            </span>
          </div>
        </div>
        <p className="goal-dim">Lead orchestrates without asking; workers run in Auto mode inside worktrees and verify checks before waking Lead.</p>
        {err && <p className="goal-err" role="alert">{err}</p>}
        <div className="modal-actions">
          <button type="submit" className="btn accent" disabled={!ready} title="Ctrl Enter">{busy ? 'Starting...' : 'Set goal'}</button>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- the card

const LAMP: Record<Goal['status'], string> = { active: 'working', waiting_plan: 'warn', escalated: 'warn', ready: 'done', abandoned: 'off' };
const hm = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const CRIT: Record<GoalCriterion['status'], string> = { open: 'Open', met: 'Met', blocked: 'Blocked' };

const Criteria = ({ g }: { g: Goal }) => (
  <ol className="goal-list">
    {g.criteria.map((c, i) => (
      <li key={i} className={c.status}>
        <span className="goal-crit-s">{CRIT[c.status]}</span>
        <span>{c.text}{c.evidence && <small>{c.evidence}</small>}</span>
      </li>
    ))}
  </ol>
);
const Reviews = ({ g }: { g: Goal }) =>
  g.reviews.length ? (
    <div className="goal-part">
      <div className="dn-label">Review log</div>
      <ul className="goal-log">
        {[...g.reviews].reverse().map((r, i) => (
          <li key={`${r.at}-${i}`}>
            <span className={r.verdict === 'ok' ? 'ok' : 'warn'}>{r.verdict === 'ok' ? 'Passed' : `Round ${r.round}`}</span>
            <span>{r.worker && <b>{r.worker}: </b>}{r.summary}</span>
            <time>{hm(r.at)}</time>
          </li>
        ))}
      </ul>
    </div>
  ) : null;

/** One line of yours into the goal: Enter sends. The error stays under it, and what you typed. */
function Say({ label, placeholder, send, other }: { label: string; placeholder: string; send: (text: string) => Promise<string | undefined>; /** A second key, given what is typed. */ other?: (text: string) => React.ReactNode }) {
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const go = async () => {
    if (!text.trim()) return;
    const no = await send(text.trim());
    setErr(no ?? '');
    if (!no) setText('');
  };
  return (
    <>
      <div className="goal-say">
        <textarea
          rows={1}
          value={text}
          aria-label={placeholder}
          placeholder={placeholder}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void go());
            else if (e.key === 'Escape') (e.preventDefault(), e.currentTarget.blur());
            e.stopPropagation();
          }}
        />
        <button className="btn" disabled={!text.trim()} onClick={() => void go()}>{label}</button>
        {other?.(text.trim())}
      </div>
      {err && <p className="goal-err" role="alert">{err}</p>}
    </>
  );
}

function PlanBody({ g }: { g: Goal }) {
  const [err, setErr] = useState('');
  return (
    <>
      <div className="goal-plan"><Rich text={g.planProposed ?? ''} /></div>
      <Say
        label="Send changes"
        placeholder="What to change in the plan"
        send={(t) => window.quill.replyGoal(g.id, t)}
        other={(t) => <button className="btn accent" title={t ? 'Carry it out, with what you typed as notes' : 'Carry it out as proposed, without asking again'} onClick={() => void window.quill.approveGoalPlan(g.id, t).then((no) => setErr(no ?? ''))}>Approve &amp; Go</button>}
      />
      {err && <p className="goal-err" role="alert">{err}</p>}
    </>
  );
}
function AskBody({ g }: { g: Goal }) {
  const e = g.escalation;
  const [err, setErr] = useState('');
  const reply = (t: string) => window.quill.replyGoal(g.id, t);
  if (!e) return null;
  return (
    <>
      <div className="goal-q"><Rich text={e.question} /></div>
      {e.recommendation && <div className="goal-part"><div className="dn-label">It recommends</div><Rich text={e.recommendation} /></div>}
      {!!e.options?.length && (
        <div className="goal-pills">
          {e.options.map((o) => <button key={o} className="orc-pill" title="Answer with this" onClick={() => void reply(o).then((no) => setErr(no ?? ''))}>{o}</button>)}
        </div>
      )}
      <Say label="Reply & resume" placeholder="Your answer" send={reply} />
      {err && <p className="goal-err" role="alert">{err}</p>}
    </>
  );
}

/** Show what a session changed: its Changes tab. */
function inspectChanges(laneId: string) {
  focusSession(laneId);
  setTimeout(() => window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { laneId } })), 150);
}
function Branch({ b }: { b: NonNullable<Goal['deliverable']>['branches'][number] }) {
  const lanes = useOpenLanes();
  const l = lanes.find((x) => x.id === b.laneId);
  const [state, setState] = useState<'merging' | 'merged'>();
  const [err, setErr] = useState('');
  const merge = async () => {
    setState('merging');
    const no = await window.quill.mergeWorktree(b.laneId).catch((e) => String(e));
    setErr(no ?? '');
    setState(no ? undefined : 'merged');
  };
  const merged = state === 'merged' || l?.worktree?.merged;
  return (
    <div className="goal-branch">
      <span className="goal-branch-n" title={`${b.ahead} ${b.ahead === 1 ? 'commit' : 'commits'} for ${b.into}`}>{b.name}<code>{b.branch}</code></span>
      {l && <button className="df-x" title={`See what ${b.name} changed`} onClick={() => inspectChanges(l.id)}>Inspect Changes</button>}
      {merged ? <span className="goal-badge ok">Merged</span> : l ? <button className="df-x" disabled={!!state || l.status === 'working'} title={`Merge into ${b.into}, then close ${b.name} and remove its worktree`} onClick={() => void merge()}>{state ? 'Merging...' : `Merge ${b.branch}`}</button> : <span className="goal-dim">session closed</span>}
      {err && <p className="goal-err" role="alert">{err}</p>}
    </div>
  );
}
function ReadyBody({ g }: { g: Goal }) {
  const d = g.deliverable;
  const { at, err, save } = useStandards(g.leadId);
  const [std, setStd] = useState<{ n: number; first: string }>();
  const [saved, setSaved] = useState('');
  if (!d) return null;
  const offer = (first: string) => (setSaved(''), setStd((x) => ({ n: (x?.n ?? 0) + 1, first: first.slice(0, STANDARD_CAP) })));
  return (
    <>
      <div className="goal-badges">
        {d.check && <span className={`goal-badge ${d.check.ok ? 'ok' : 'warn'}`} title={`${d.check.cmd} at ${hm(d.check.at)}`}>{d.check.ok ? 'CHECK PASS' : 'CHECK FAILED'} ({Math.round(d.check.ms / 1000)}s)</span>}
        {d.branches.length > 0 && <span className="goal-badge ok" title="Nothing uncommitted when it was signed off">WORKTREES CLEAN</span>}
        {d.branches.length > 0 && d.mergeClean && <span className="goal-badge ok" title="Merged one after the other in a dry run when it was signed off; nothing was changed">MERGE DRY-RUN OK</span>}
        {!d.check && <span className="goal-badge" title={g.requireCheck ? 'This project has no check command' : 'You did not ask for it'}>NO CHECK RUN</span>}
      </div>
      <Rich text={d.summary} />
      {d.branches.map((b) => <Branch key={b.branch} b={b} />)}
      <Criteria g={g} />
      {d.caughtAndFixed.length > 0 && (
        <div className="goal-part">
          <div className="dn-label">What your Manager caught</div>
          <ul className="goal-caught">
            {d.caughtAndFixed.map((c) => <li key={c}><span>{c}</span>{at && <button className="df-x" title="Make it a rule for every agent in this project" onClick={() => offer(c)}>As standard</button>}</li>)}
          </ul>
        </div>
      )}
      <Reviews g={g} />
      <div className="goal-foot">
        {at && std && <StandardInput key={std.n} at={at} save={save} first={std.first} focus onDone={(ok) => (setStd(undefined), setSaved(ok ? 'Standard saved' : ''))} />}
        {err && <p className="goal-err" role="alert">{err}</p>}
        <Say
          label="Request Tweaks"
          placeholder="What should be different"
          send={(t) => window.quill.replyGoal(g.id, t)}
        />
        <div className="goal-keys">
          {!d.branches.length && <button className="df-x" onClick={() => inspectChanges(g.leadId)}>Inspect Changes</button>}
          {at && <button className="df-x" title="Add a rule for every agent in this project" onClick={() => offer('')}>+ Save Standard</button>}
          <button className="df-x" title="Put it away; sessions and worktrees stay" onClick={() => window.quill.dismissGoal(g.id)}>Dismiss</button>
          <span className="goal-dim" role="status">{saved}</span>
        </div>
      </div>
    </>
  );
}

/** A goal as it stands: one line while it runs, open when it needs you. */
export const GoalCard = React.memo(function GoalCard({ g, lead }: { g: Goal; /** Named where the card is not in its own chat. */ lead?: LaneSummary }) {
  const calls = g.status !== 'active';
  const [open, setOpen] = useState(calls);
  const [ending, setEnding] = useState(false);
  useEffect(() => (setOpen(g.status !== 'active'), setEnding(false)), [g.status]);
  const body = useId();
  return (
    <section className={`goal-card ${g.status}`} aria-label={`Goal: ${g.objective}`}>
      <div className="goal-strip">
        <button className="goal-strip-h" aria-expanded={open} aria-controls={body} title={g.objective} onClick={() => setOpen(!open)}>
          <Ico n={open ? 'chevron-down' : 'chevron-right'} size={11} />
          <span className={`hf-lamp ${LAMP[g.status]}`} aria-hidden="true" />
          <span className="goal-tag">Goal</span>
          <span className="goal-obj">{g.objective}</span>
        </button>
        {lead && <button className="team-ev-who" title={`Go to ${lead.name}`} onClick={() => focusSession(lead.id)}>{lead.name}</button>}
        {calls ? <span className="goal-word">{GOAL_WORD[g.status]}</span> : <span className="goal-n">{metOf(g)} criteria{'  \u00b7  '}Round {g.rounds}/{g.maxRounds}</span>}
        {g.status !== 'ready' &&
          (ending ? (
            <>
              <button className="df-x bad team-stop" title="Stop every turn in the team and end the goal; sessions and worktrees stay" onClick={() => (window.quill.stopTeam(g.leadId), window.quill.dismissGoal(g.id))}>End goal</button>
              <button className="df-x" onClick={() => setEnding(false)}>Keep</button>
            </>
          ) : (
            <button className="df-x bad" title="Stop the team and end this goal" onClick={() => setEnding(true)}>Stop</button>
          ))}
      </div>
      {open && (
        <div className="goal-body" id={body}>
          {g.status === 'waiting_plan' && <PlanBody g={g} />}
          {g.status === 'escalated' && <AskBody g={g} />}
          {g.status === 'ready' ? <ReadyBody g={g} /> : g.status !== 'waiting_plan' && <><Criteria g={g} /><Reviews g={g} /></>}
        </div>
      )}
    </section>
  );
});
/** The goal of the session a pane shows, over its chat. */
export function PaneGoal({ laneId }: { laneId: string }) {
  const g = useGoals().find((x) => x.leadId === laneId);
  return g ? <GoalCard key={g.id} g={g} /> : null;
}

// ---------------------------------------------------------------- the rail

/** What the rail says of the goal a session leads. */
export const goalTitle = (g: Goal) => `Goal: ${g.objective}\n${GOAL_WORD[g.status]}, ${metOf(g)} criteria met`;
export const goalsByLead = (L: Pick<LanesWire, 'goals'>) => new Map((L.goals ?? []).map((g) => [g.leadId, g] as const));
export const GoalMark = ({ status, title, cls = '' }: { status: Goal['status']; title: string; cls?: string }) => (
  <span className={`rl-goal ${status}${cls ? ` ${cls}` : ''}`} title={title} aria-label={title}>
    <Ico n="flag" size={11} />
    {status !== 'active' && <span className={`hf-lamp ${LAMP[status]}`} />}
  </span>
);
