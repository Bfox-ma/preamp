// The Council screen (docs/systems/council.md; design C3, 2026-12-18). Go > Council. Seats (any accounts) deliberate on
// one question, read-only. On top a plain sentence of what is going on and the steps of the debate. The floor: every
// seat as a small tile, then the debate as one thread in reading order, each turn whole with the answers the others
// gave it (agree, object, add; passes in one line); it follows new cards only while you are at the end. No live text:
// a seat at work shows as one quiet line until its turn lands. Beside it, where the room stands: the points and who
// backs or argues against them. The verdict lands at the end of the thread with its hand-off (a session on one seat's agent). Each turn's tool calls open in the trace drawer; you speak from the bar at the foot.
// The room runs in main (src/main/council.ts on src/core/council.ts); this only draws its wire.
// Type-only imports from core/council.ts: it pulls in Node code, which the renderer must not load.
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Agent, CouncilPace, CouncilPoint, CouncilTone, CouncilTurn, CouncilWire, Interjection, Reaction, Seat, SeatWire, TraceRow } from '../../core/council';
import type { CouncilSeatOption } from '../../main/council';
import type { AccountInfo } from '../../main/accounts';
import { ANTIGRAVITY_GRADIENT, colorCss, colorSolid } from '../../core/app';
import { AccountMark, Ico } from './icons';
import { BackToSessions, CallHead, Ro, Vfd } from './ui';
import { DetailsToggle } from './DetailsNow';
import { glide } from './instant';
import type { ToolCall } from '../../core/session';

export const OPEN_COUNCIL = 'quill:council-toggle';
/** Show the Council screen (not a toggle): a session's council row, clicked. */
export const SHOW_COUNCIL = 'quill:council-show';
const JUMP_SEAT_EVENT = 'quill:council-jump';
let shown = false;
export const councilShown = () => shown;

// Shared live store so CouncilView (center) and CouncilDetails (right Details pane) share one IPC subscription.
type CouncilStore = { wire: CouncilWire | null; opts: { accounts: CouncilSeatOption[]; table: string[]; max: number } };
let cState: CouncilStore = { wire: null, opts: { accounts: [], table: [], max: 6 } };
const cSubs = new Set<() => void>();
let cOff: (() => void) | undefined;
const emitCouncil = (next: CouncilStore) => {
  cState = next;
  cSubs.forEach((f) => f());
};
function refreshCouncil() {
  void window.quill.councilGet().then((r) => emitCouncil({ wire: r.wire, opts: { accounts: r.accounts, table: r.table, max: r.max } }));
}
function subscribeCouncil(fn: () => void) {
  cSubs.add(fn);
  if (!cOff) {
    refreshCouncil();
    cOff = window.quill.onCouncil((w) => emitCouncil({ ...cState, wire: w }));
  }
  return () => {
    cSubs.delete(fn);
    if (!cSubs.size && cOff) {
      cOff();
      cOff = undefined;
    }
  };
}
function useCouncilStore(): CouncilStore {
  return useSyncExternalStore(subscribeCouncil, () => cState);
}
/** A new council being set up, shared by the start screen (seats, question) and Details (how it runs), like the room's
 *  controls during a debate. open: the start screen shows even while a room exists (New council). */
type Draft = { open: boolean; cwd: string; rounds: number; pace: CouncilPace; tone: CouncilTone };
let draft: Draft = { open: false, cwd: '', rounds: 3, pace: 'auto', tone: 'floor' };
const dSubs = new Set<() => void>();
function setDraft(p: Partial<Draft>) {
  draft = { ...draft, ...p };
  dSubs.forEach((f) => f());
}
function useDraft(): Draft {
  return useSyncExternalStore(
    (f) => (dSubs.add(f), () => dSubs.delete(f)),
    () => draft,
  );
}
function jumpToSeat(seat: Seat) {
  window.dispatchEvent(new CustomEvent(JUMP_SEAT_EVENT, { detail: seat }));
}

/** App's center switch for the Council screen, like Usage: Go > Council toggles it. */
export function useCouncilSwitch<V extends string>(view: V, setView: (v: V) => void) {
  const live = useRef({ view, setView });
  live.current = { view, setView };
  shown = view === 'council';
  useEffect(() => {
    const toggle = () => live.current.setView((live.current.view === 'council' ? 'lanes' : 'council') as V);
    const show = () => (setDraft({ open: false }), live.current.setView('council' as V));
    window.addEventListener(OPEN_COUNCIL, toggle);
    window.addEventListener(SHOW_COUNCIL, show);
    return () => (window.removeEventListener(OPEN_COUNCIL, toggle), window.removeEventListener(SHOW_COUNCIL, show));
  }, []);
}

const AGENT_NAME: Record<Agent, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
const STATE_WORD: Record<SeatWire['state'], string> = {
  waiting: 'Waiting',
  reading: 'Reading',
  talking: 'Talking',
  reacting: 'Answering',
  listening: 'Listening',
  'up-next': 'Up next',
  agreed: 'Agreed',
  error: 'No answer',
  off: 'Off',
};
/** The tile's lamp and word colour for a state. */
const STATE_TONE: Record<SeatWire['state'], 'work' | 'ok' | 'dim' | 'err'> = {
  waiting: 'dim',
  reading: 'work',
  talking: 'work',
  reacting: 'work',
  listening: 'dim',
  'up-next': 'dim',
  agreed: 'ok',
  error: 'err',
  off: 'dim',
};
const STANCE_WORD: Record<CouncilTurn['stance'], string> = {
  PROPOSAL: 'Proposal',
  CHALLENGE: 'Challenge',
  REFINING: 'Refining',
  CONCEDING: 'Conceding',
  CONVERGING: 'Converging',
  AGREE: 'Agrees',
  NOTE: 'Note',
};
const QUICK = ['Check it in the code', 'What does it cost in tokens?', 'Keep it lean'];
const QUICK_AFTER = ['Dig into the dissent', 'What could break?', 'Walk through the steps'];
const PACE_OPTS: { id: CouncilPace; label: string; short: string; title: string }[] = [
  { id: 'auto', label: 'Auto', short: 'Auto', title: 'Runs straight through until agreement or the round cap' },
  { id: 'round', label: 'Pause each round', short: 'Round', title: 'Pauses at the end of every round so you can review or add input' },
  { id: 'turn', label: 'Pause each turn', short: 'Turn', title: 'Pauses after every seat speaks so you can steer turn by turn' },
];
const TONE_OPTS: { id: CouncilTone; label: string; short: string; title: string }[] = [
  { id: 'floor', label: 'Floor debate', short: 'Floor', title: 'Plain when they agree; sharp parliamentary / primary-stage pushback when they genuinely disagree — never changes their technical verdict' },
  { id: 'straight', label: 'Straight', short: 'Straight', title: 'Plain engineering review with no debate flair' },
];
const base = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;

/** `code` and **bold** in a seat's words; everything else plain. */
function Md({ text }: { text: string }) {
  const parts = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith('`') && p.endsWith('`') && p.length > 2 ? (
          <code key={i}>{p.slice(1, -1)}</code>
        ) : p.startsWith('**') && p.endsWith('**') && p.length > 4 ? (
          <strong key={i}>{p.slice(2, -2)}</strong>
        ) : (
          <React.Fragment key={i}>{p}</React.Fragment>
        ),
      )}
    </>
  );
}
const ITEM = /^\s*(?:\d+[.)]|[-*•])\s+/;
/** Paragraphs; a paragraph whose lines are all list items is a list; other single line breaks stay breaks. */
function Prose({ text }: { text: string }) {
  return (
    <>
      {text
        .split(/\n{2,}/)
        .filter((x) => x.trim())
        .map((para, i) => {
          const lines = para.trim().split('\n');
          if (lines.every((l) => ITEM.test(l))) {
            const items = lines.map((l, j) => (
              <li key={j}>
                <Md text={l.replace(ITEM, '')} />
              </li>
            ));
            return /^\s*\d/.test(lines[0]) ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
          }
          return (
            <p key={i}>
              {lines.map((l, j) => (
                <React.Fragment key={j}>
                  {j > 0 && <br />}
                  <Md text={l} />
                </React.Fragment>
              ))}
            </p>
          );
        })}
    </>
  );
}

type Colour = (agent: Agent, id?: string) => string | undefined;
function seatColour(agent: Agent, accountId: string | undefined, accounts: AccountInfo[]): string | undefined {
  const a = accounts.find((x) => x.id === accountId) ?? accounts.find((x) => (agent === 'claude' ? !x.kind : x.kind === agent));
  return a?.color ?? (agent === 'antigravity' ? ANTIGRAVITY_GRADIENT : undefined);
}

export function CouncilView({ accounts, folder, onLeave }: { accounts: AccountInfo[]; folder?: string; onLeave?: () => void }) {
  const { wire, opts } = useCouncilStore();
  const d = useDraft();
  useEffect(() => refreshCouncil(), []);
  useEffect(() => {
    if (!draft.cwd) setDraft({ cwd: wire?.cwd ?? folder ?? '' });
  }, [wire?.cwd, folder]);
  const colour: Colour = (agent, id) => seatColour(agent, id, accounts);
  if (!wire || d.open)
    return (
      <Setup
        options={opts.accounts}
        table={opts.table}
        max={opts.max}
        colour={colour}
        onLeave={onLeave}
        onBack={wire ? () => setDraft({ open: false }) : undefined}
        onStart={async (a) => {
          const r = await window.quill.councilStart({ ...a, cwd: draft.cwd, rounds: draft.rounds, pace: draft.pace, tone: draft.tone });
          if (r.wire) {
            emitCouncil({ ...cState, wire: r.wire });
            setDraft({ open: false });
          }
          return r.error;
        }}
      />
    );
  return <Room w={wire} colour={colour} onNew={() => setDraft({ open: true })} onLeave={onLeave} />;
}

/** Right-hand Details pane while viewing Council (replaces the session Details panel in App.tsx). */
export function CouncilDetails({ accounts, onLeave, onCollapse }: { accounts: AccountInfo[]; onLeave?: () => void; onCollapse?: () => void }) {
  const { wire: w } = useCouncilStore();
  const d = useDraft();
  const colour: Colour = (agent, id) => seatColour(agent, id, accounts);
  if (!w || d.open) {
    return (
      <aside className="inspector wl df cn-details" aria-label="Council details">
        {onCollapse && <DetailsToggle open onClick={onCollapse} />}
        <header className="df-head">
          <span className="df-name">New council</span>
          <div className="df-sub">
            <span className="df-where ellipsis" title={d.cwd}>
              {d.cwd ? base(d.cwd) : 'no folder'} · read-only
            </span>
          </div>
        </header>
        <div className="df-list">
          <section className="df-sec" aria-label="Room">
            <div className="df-lbl">
              <span className="hf-label">Room</span>
              <span className="hf-rule" />
            </div>
            <div className="df-well cn-dt-ctrl">
              <div className="cn-dt-row">
                <span className="cn-dt-k">Rounds</span>
                <div className="cn-seg compact" title="The most rounds before the verdict (it stops sooner when every seat agrees)">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" className={d.rounds === n ? 'on' : undefined} onClick={() => setDraft({ rounds: n })}>
                      {n}
                    </button>
                  ))}
                </div>
              </div>
              <div className="cn-dt-row">
                <span className="cn-dt-k">Advance</span>
                <div className="cn-seg compact" title="When the council pauses on its own">
                  {PACE_OPTS.map((o) => (
                    <button key={o.id} type="button" className={d.pace === o.id ? 'on' : undefined} title={o.title} onClick={() => setDraft({ pace: o.id })}>
                      {o.short}
                    </button>
                  ))}
                </div>
              </div>
              <div className="cn-dt-row">
                <span className="cn-dt-k">Tone</span>
                <div className="cn-seg compact" title="Debate style (never changes the technical conclusion)">
                  {TONE_OPTS.map((o) => (
                    <button key={o.id} type="button" className={d.tone === o.id ? 'on' : undefined} title={o.title} onClick={() => setDraft({ tone: o.id })}>
                      {o.short}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>
          <section className="df-sec" aria-label="How it works">
            <div className="df-lbl">
              <span className="hf-label">How it works</span>
              <span className="hf-rule" />
            </div>
            <div className="df-well cn-dt-guide">
              <p>Every seat reads the folder and writes its opening blind. Then they take turns; after each turn the others may agree, object, add or pass.</p>
              <p>It stops when every seat agrees or the rounds run out, and one seat writes the verdict. Nothing in the folder changes.</p>
              <p>
                From any session, <code>/council what to plan</code> asks the council and brings the verdict back as a plan.
              </p>
            </div>
          </section>
          {w && (
            <div className="cn-dt-foot">
              <button className="cn-btn wide" onClick={() => setDraft({ open: false })}>
                Back to the room
              </button>
            </div>
          )}
        </div>
      </aside>
    );
  }
  const live = w.status === 'running' || w.status === 'paused' || w.status === 'verdict';
  const canTalk = live || w.status === 'done';
  const hasFollowUp = !!w.verdict && (w.turns.some((t) => t.at > w.verdict!.at) || w.interjections.some((i) => i.at > w.verdict!.at));
  const lastOf = (id: Seat) => w.turns.filter((t) => t.seat === id).pop();
  const agreedSeats = w.seats.filter((s) => lastOf(s.seat)?.agreed);
  const disputed = w.points.filter((p) => p.stands.some((x) => x.stand === 'against'));
  const aligned = w.points.filter((p) => !p.stands.some((x) => x.stand === 'against'));
  const cOf = (s: Seat) => {
    const x = w.seats.find((y) => y.seat === s);
    return x ? colour(x.agent, x.accountId) : undefined;
  };
  const statusWord =
    w.status === 'done'
      ? hasFollowUp
        ? 'Follow-up done'
        : 'Verdict in'
      : w.status === 'verdict'
        ? 'Writing verdict'
        : w.status === 'paused'
          ? 'Paused'
          : w.status === 'stopped'
            ? 'Ended'
            : w.status === 'error'
              ? 'Error'
              : w.round > w.rounds
                ? `Follow-up ${w.round - w.rounds}`
                : w.round <= 1
                  ? 'Openings'
                  : `Round ${w.round} of ${w.rounds}`;
  return (
    <aside className="inspector wl df cn-details" aria-label="Council details">
      {onCollapse && <DetailsToggle open onClick={onCollapse} />}
      <header className="df-head">
        <div className="cn-dt-top">
          <span className="df-name">Council</span>
          <span className={`cn-state ${w.status}`}>
            <span className="cn-lamp" />
            {statusWord}
          </span>
        </div>
        <div className="df-sub">
          <span className="df-where ellipsis" title={w.cwd}>
            {base(w.cwd)} · read-only · {w.seats.length} seats
          </span>
        </div>
      </header>

      <div className="df-list">
        {/* Consensus & live controls */}
        <section className="df-sec" aria-label="Consensus">
          <div className="df-lbl">
            <span className="hf-label">Consensus</span>
            <span className="hf-rule" />
          </div>
          <div className="df-well cn-dt-cons">
            <div className="cn-count">
              <Vfd text={`${agreedSeats.length}/${w.seats.length}`} />
              <span className="cn-hint">{agreedSeats.length === w.seats.length ? 'unanimous agreement' : 'seats signed'}</span>
            </div>
            <div className="cn-dt-btns">
              {w.status === 'paused' && (
                <>
                  <button className="cn-btn primary wide" onClick={() => window.quill.councilPause(false)}>
                    Continue
                  </button>
                  <button className="cn-btn wide" onClick={() => window.quill.councilStep()}>
                    Next turn
                  </button>
                </>
              )}
              {(w.status === 'running' || w.status === 'paused') && (
                <button className="cn-btn primary wide" disabled={w.verdictAsked} onClick={() => window.quill.councilVerdict()} title="The turn running now finishes first">
                  {w.verdictAsked ? 'Verdict asked...' : w.verdict ? 'Update verdict now' : 'Write verdict now'}
                </button>
              )}
              {w.status === 'done' && hasFollowUp && (
                <button className="cn-btn primary wide" onClick={() => window.quill.councilVerdict()}>
                  Update verdict
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Pacing & Tone */}
        {canTalk && (
          <section className="df-sec" aria-label="Room">
            <div className="df-lbl">
              <span className="hf-label">Room</span>
              <span className="hf-rule" />
            </div>
            <div className="df-well cn-dt-ctrl">
              <div className="cn-dt-row">
                <span className="cn-dt-k">Advance</span>
                <div className="cn-seg compact" title="When the council pauses automatically">
                  {PACE_OPTS.map((o) => (
                    <button key={o.id} type="button" className={w.pace === o.id ? 'on' : undefined} title={o.title} onClick={() => window.quill.councilPace(o.id)}>
                      {o.short}
                    </button>
                  ))}
                </div>
              </div>
              <div className="cn-dt-row">
                <span className="cn-dt-k">Tone</span>
                <div className="cn-seg compact" title="Debate style (never changes the technical conclusion)">
                  {TONE_OPTS.map((o) => (
                    <button key={o.id} type="button" className={w.tone === o.id ? 'on' : undefined} title={o.title} onClick={() => window.quill.councilTone(o.id)}>
                      {o.short}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Key Points: Disputed vs Aligned */}
        <section className="df-sec" aria-label="Where the room stands">
          <div className="df-lbl">
            <span className="hf-label">Key points</span>
            <span className="hf-rule" />
            {disputed.length > 0 && <span className="df-lbl-v cn-disp-n">{disputed.length} disputed</span>}
          </div>
          <div className="df-well cn-dt-points">
            {!w.points.length && <div className="cn-empty">Points appear once seats have spoken.</div>}
            {disputed.length > 0 && (
              <div className="cn-pt-group">
                <span className="cn-pt-sub err">Clashing now</span>
                {disputed.slice(0, 3).map((p, i) => (
                  <PointRow key={`d${i}`} p={p} w={w} cOf={cOf} />
                ))}
              </div>
            )}
            {aligned.length > 0 && (
              <div className="cn-pt-group">
                <span className="cn-pt-sub ok">Aligned</span>
                {aligned.slice(0, 4).map((p, i) => (
                  <PointRow key={`a${i}`} p={p} w={w} cOf={cOf} />
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </aside>
  );
}

function Head({ sub, left, right }: { sub?: React.ReactNode; left?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="cn-head">
      {left}
      <span className="cn-title">Council</span>
      {sub && <span className="cn-where">{sub}</span>}
      <span className="cn-grow" />
      {right}
    </div>
  );
}

// ---------------------------------------------------------------- setup (C3: the question large, seats as chips)

const optLabel = (o: CouncilSeatOption) => (o.agent === 'claude' ? `Claude · ${o.label}` : AGENT_NAME[o.agent]);

function Setup({ options, table, max, colour, onStart, onBack, onLeave }: { options: CouncilSeatOption[]; table: string[]; max: number; colour: Colour; onStart: (a: { question: string; seats: string[] }) => Promise<string | undefined>; onBack?: () => void; onLeave?: () => void }) {
  const d = useDraft();
  /** One account id per seat (an account may sit twice). */
  const [seats, setSeats] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [err, setErr] = useState<string>();
  /** The account menu: for a seat (its index: change its account) or 'add' (a new seat). */
  const [menu, setMenu] = useState<number | 'add' | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setSeats((cur) => (cur.length ? cur : table)), [table]);
  useEffect(() => {
    if (menu === null) return;
    const close = () => setMenu(null);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);
  useLayoutEffect(() => {
    const el = ask.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [q]);
  const ok = !!d.cwd && seats.length >= 2 && !!q.trim() && !busy;
  const start = async () => {
    if (!ok) return;
    setBusy(true);
    setErr(undefined);
    const e = await onStart({ question: q, seats });
    setBusy(false);
    setErr(e);
  };
  const opt = (id: string) => options.find((o) => o.accountId === id);
  /** The accounts menu, under a seat or + Seat: picking one changes that seat or adds one. */
  const Menu = ({ at }: { at: number | 'add' }) => (
    <div className="cn-menu" role="menu">
      {at !== 'add' && <div className="cn-menu-h">Seat {at + 1} sits on</div>}
      {options.map((o) => {
        const mine = at !== 'add' && seats[at] === o.accountId;
        const again = !mine && seats.includes(o.accountId);
        return (
          <button
            key={o.accountId}
            className={`cn-mi${mine ? ' on' : ''}`}
            role="menuitem"
            disabled={!o.ready}
            onClick={() => {
              setSeats((cur) => (at === 'add' ? [...cur, o.accountId] : cur.map((x, j) => (j === at ? o.accountId : x))));
              setMenu(null);
            }}
          >
            <AccountMark kind={o.agent} color={colour(o.agent, o.accountId) ?? o.color} size={14} glow={false} />
            <span className="cn-mi-l">
              {optLabel(o)}
              {again ? ' (again)' : ''}
            </span>
            <span className="cn-mi-m">{!o.ready ? 'not signed in' : mine ? 'this seat' : again ? 'a second seat' : o.pct !== undefined ? `${Math.round(o.pct)}% of 5h used` : ''}</span>
          </button>
        );
      })}
    </div>
  );
  // The chamber: the seats (and + Seat) on an arc, the middle ones higher.
  const n = seats.length + (seats.length < max ? 1 : 0);
  const at = (i: number) => {
    const t = n === 1 ? 0 : (i / (n - 1)) * 2 - 1; // -1 .. 1
    return { left: `${50 + t * 41}%`, top: `${Math.round(t * t * 64)}px` };
  };
  return (
    <div className="cn-screen">
      <Head
        left={onLeave && <BackToSessions />}
        sub={<span className="cn-dim">new council · read-only</span>}
        right={onBack && <button className="cn-btn" onClick={onBack}>Back to the room</button>}
      />
      <div className="cn-chamber">
        <span className="cn-label cn-chamber-l">The chamber · click a seat to change its account</span>
        <div className="cn-arc" />
        <div className="cn-chairs">
          {seats.map((id, i) => {
            const o = opt(id);
            const c = o ? (colour(o.agent, o.accountId) ?? o.color) : undefined;
            return (
              <div key={i} className={`cn-chair${o?.ready === false ? ' off' : ''}${menu === i ? ' open' : ''}`} style={{ ...at(i), '--cn-edge': colorCss(c, 90) ?? 'var(--line-3)', '--cn-c': colorSolid(c) ?? 'var(--ink-3)' } as React.CSSProperties} onMouseDown={(e) => e.stopPropagation()}>
                <button className="cn-chair-b" title="Change this seat's account" aria-haspopup="menu" onClick={() => setMenu((m) => (m === i ? null : i))}>
                  {o && <AccountMark kind={o.agent} color={c} size={22} />}
                  <b>{o ? AGENT_NAME[o.agent] : id}</b>
                  <span className="cn-acct">{o ? (o.agent === 'claude' ? o.label : o.label !== AGENT_NAME[o.agent] ? o.label : 'signed in') : ''}</span>
                  {o?.pct !== undefined && <span className="cn-chair-m">{Math.round(o.pct)}% of 5h used</span>}
                </button>
                <button className="cn-chipx cn-chair-x" title="Remove this seat" onClick={() => (setSeats((cur) => cur.filter((_, j) => j !== i)), setMenu(null))}>
                  &times;
                </button>
                {menu === i && <Menu at={i} />}
              </div>
            );
          })}
          {seats.length < max && (
            <div className="cn-chair add" style={at(seats.length)} onMouseDown={(e) => e.stopPropagation()}>
              <button className="cn-chair-b" onClick={() => setMenu((m) => (m === 'add' ? null : 'add'))}>
                + Seat
              </button>
              {menu === 'add' && <Menu at="add" />}
            </div>
          )}
        </div>
      </div>

      <div className="cn-setup-mid">
        {seats.length < 2 ? (
          <span className="cn-hint">Seat at least two.</span>
        ) : (
          <>
            <span className="cn-setup-t">What should the council decide?</span>
            <span className="cn-hint">
              Ask below like you would in a session. The seats see only your question and the code in <b>{d.cwd ? base(d.cwd) : 'the folder'}</b>, so say the goal, the constraints and the files that matter.
            </span>
          </>
        )}
        {err && <span className="cn-err">{err}</span>}
      </div>

      <div className="dock cn-dock">
        <div className={`composer pc-card${busy ? ' pc-work' : ''}`}>
          <div className="composer-row">
            <div className="qc-field">
              <textarea
                ref={ask}
                rows={2}
                value={q}
                autoFocus
                aria-label="Ask the council"
                placeholder="Ask the council (Enter to convene, Shift+Enter for a new line)"
                spellCheck={false}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void start();
                  }
                }}
              />
            </div>
            <span className="pc-act pk">
              <button className={`pk-lit pk-send${ok ? ' on' : ''}`} tabIndex={-1} disabled={!ok} title="Convene (Enter)" onMouseDown={(e) => e.preventDefault()} onClick={() => void start()}>
                <Ico n="send" /> {busy ? 'Starting...' : 'Convene'}
              </button>
            </span>
          </div>
        </div>
        <div className="pc-strip">
          <button type="button" className="pc-cell" title={d.cwd || 'Pick the folder the council reads'} onClick={async () => setDraft({ cwd: (await window.quill.chooseFolder(d.cwd || undefined)) ?? d.cwd })}>
            <span className="hf-label">In</span>
            <span>{d.cwd ? base(d.cwd) : 'pick a folder'}</span>
          </button>
          <span className="pc-cell">
            <span className="hf-label">Seats</span>
            <span>{seats.length}</span>
          </span>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the room (C3: the floor and where the room stands)

type Trace = { seat: Seat; title: string; rows: TraceRow[] };

function Room({ w, colour, onNew, onLeave }: { w: CouncilWire; colour: Colour; onNew: () => void; onLeave?: () => void }) {
  const [trace, setTrace] = useState<Trace>();
  const [say, setSay] = useState('');
  const [target, setTarget] = useState<Seat | ''>('');
  const [handed, setHanded] = useState<string>();
  const [topicFull, setTopicFull] = useState(false);
  const sayRef = useRef<HTMLTextAreaElement>(null);
  const live = w.status === 'running' || w.status === 'paused' || w.status === 'verdict';
  const working = w.status === 'running' || w.status === 'verdict';
  const canTalk = live || w.status === 'done';
  const seatOf = (s: Seat) => w.seats.find((x) => x.seat === s);
  const cOf = (s: Seat) => {
    const x = seatOf(s);
    return x ? colour(x.agent, x.accountId) : undefined;
  };
  const targetSeat = target ? seatOf(target) : undefined;
  useLayoutEffect(() => {
    const el = sayRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [say]);
  const send = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    const prefix = targetSeat && !t.toLowerCase().startsWith(targetSeat.name.toLowerCase()) ? `${targetSeat.name}, ` : '';
    window.quill.councilSay(`${prefix}${t}`);
    setSay('');
  };
  const cycleTarget = () => {
    const ids: (Seat | '')[] = ['', ...w.seats.map((s) => s.seat)];
    setTarget(ids[(ids.indexOf(target) + 1) % ids.length]);
  };
  const hand = async (h: Parameters<typeof window.quill.councilHandoff>[0]) => {
    setHanded('Working...');
    setHanded((await window.quill.councilHandoff(h)).text);
  };
  const openTrace = (t: CouncilTurn) => setTrace({ seat: t.seat, rows: t.trace, title: `${t.name}, round ${t.round}` });
  const chips = w.status === 'done' ? QUICK_AFTER : QUICK;
  const longTopic = w.question.length > 170 || w.question.includes('\n');
  const latestTurn = w.turns[w.turns.length - 1];
  const challengedNames = latestTurn?.stance === 'CHALLENGE' ? latestTurn.to.map((x) => x.toLowerCase()) : [];
  const sayPlaceholder =
    w.status === 'done'
      ? "Keep talking to the council (e.g. 'Codex, what about...') — they keep the whole debate in mind"
      : w.status === 'paused'
        ? 'Add your input while paused — every seat hears it when you Continue'
        : 'Say something to the room: every seat hears it on its next turn';
  return (
    <div className="cn-screen">
      <Head
        left={onLeave && <BackToSessions />}
        sub={
          <>
            <span title={w.cwd}>{base(w.cwd)}</span> <span className="cn-dim">· read-only · {w.seats.length} seats</span>
            {w.from && <span className="cn-from">for {w.from}: the verdict goes back to it</span>}
          </>
        }
        right={
          <>
            {canTalk && (
              <button className="cn-btn" onClick={() => window.quill.councilClose()}>
                End
              </button>
            )}
            <button className="cn-btn" onClick={onNew}>
              New council
            </button>
          </>
        }
      />

      {/* Topic / Motion card + visual debate state bar */}
      <div className="cn-hero">
        <div className="cn-motion">
          <div className="cn-motion-head">
            <span className="cn-label">Topic</span>
            <span className="cn-motion-meta">{base(w.cwd)} · {w.tone === 'floor' ? 'Floor debate' : 'Straight'}</span>
            <span className="cn-grow" />
            {longTopic && (
              <button className="cn-link" onClick={() => setTopicFull((v) => !v)}>
                {topicFull ? 'Collapse' : 'Show full topic'}
              </button>
            )}
          </div>
          <div className={`cn-motion-q${longTopic && !topicFull ? ' clamped' : ''}`}>{w.question}</div>
        </div>
        <Now w={w} />
      </div>

      {/* Full-width stage floor (CouncilDetails lives in Preamp's native right-hand Details pane) */}
      <div className="cn-stage">
        <div className="cn-tiles" style={{ gridTemplateColumns: `repeat(${Math.min(w.seats.length, 6)}, minmax(0, 1fr))` }}>
          {w.seats.map((s) => (
            <SeatTile
              key={s.seat}
              s={s}
              w={w}
              colour={colour(s.agent, s.accountId)}
              challenged={challengedNames.some((n) => s.name.toLowerCase().includes(n) || n.includes(s.name.toLowerCase()))}
            />
          ))}
        </div>
        <Thread w={w} colour={colour} cOf={cOf} seatOf={seatOf} onTrace={openTrace} hand={hand} handed={handed} />
      </div>

      {canTalk && (
        <div className="dock cn-dock">
          <div className={`composer pc-card${working ? ' pc-work' : ''}`}>
            <div className="composer-row">
              <div className="qc-field">
                <textarea
                  ref={sayRef}
                  rows={1}
                  value={say}
                  aria-label="Message the council"
                  placeholder={targetSeat ? `Message ${targetSeat.name} (Enter to send, Shift+Enter for newline)` : sayPlaceholder}
                  spellCheck={false}
                  onChange={(e) => setSay(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      send(say);
                    }
                  }}
                />
              </div>
              <span className="pc-act pk">
                <span className="pk-more">
                  {w.status === 'paused' && (
                    <button className="pk-k" tabIndex={-1} title="Continue debate" onMouseDown={(e) => e.preventDefault()} onClick={() => window.quill.councilPause(false)}>
                      <Ico n="return" />
                      <span className="pk-g">Continue</span>
                    </button>
                  )}
                  {w.status === 'running' && (
                    <button className="pk-k" tabIndex={-1} title="Pause after current turn" onMouseDown={(e) => e.preventDefault()} onClick={() => window.quill.councilPause(true)}>
                      <Ico n="mode-plan" />
                      <span className="pk-g">Pause</span>
                    </button>
                  )}
                </span>
                <button
                  className={`pk-lit pk-send${say.trim() ? ' on' : ''}`}
                  tabIndex={-1}
                  disabled={!say.trim()}
                  aria-label="Send (Enter)"
                  title="Send (Enter)"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => send(say)}
                >
                  <Ico n="send" /> Send
                </button>
              </span>
            </div>
          </div>
          <div className={`pc-strip${working ? ' pc-work' : ''}`}>
            <button type="button" className="pc-cell" onClick={cycleTarget} title="Click to address the whole room or a specific seat first">
              <span className="hf-label">To</span>
              {targetSeat ? (
                <>
                  <AccountMark kind={targetSeat.agent} color={colour(targetSeat.agent, targetSeat.accountId)} size={11} glow={false} />
                  <span>{targetSeat.name}</span>
                </>
              ) : (
                <span>Room</span>
              )}
            </button>
            <span className="cn-strip-chips">
              {chips.map((q) => (
                <button key={q} type="button" className="cn-strip-chip" onClick={() => send(q)}>
                  {q}
                </button>
              ))}
            </span>
          </div>
        </div>
      )}

      {trace && (
        <aside className="cn-trace" aria-label="Trace">
          <div className="cn-trace-head">
            {seatOf(trace.seat) && <AccountMark kind={seatOf(trace.seat)!.agent} color={cOf(trace.seat)} size={13} />}
            <span>{trace.title}</span>
            <span className="cn-dim">
              {trace.rows.length} step{trace.rows.length === 1 ? '' : 's'}
            </span>
            <span className="cn-grow" />
            <button className="cn-btn" onClick={() => setTrace(undefined)}>
              Close
            </button>
          </div>
          <div className="cn-trace-list">
            {!trace.rows.length && <div className="cn-empty">No tool calls: it answered from what it already knew.</div>}
            {trace.rows.map((r, i) => (
              <div key={i} className={`cn-tr ${r.status}`}>
                <span className="cn-tr-lamp" />
                <span className="cn-tr-tool">{r.tool}</span>
                <span className="cn-tr-arg">{r.arg}</span>
                {r.out && <span className="cn-tr-out">{r.out}</span>}
              </div>
            ))}
          </div>
        </aside>
      )}
    </div>
  );
}

const names = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** What is going on, in a plain sentence, and the steps of the debate with the current one lit. */
function Now({ w }: { w: CouncilWire }) {
  const talking = w.seats.find((s) => s.state === 'talking');
  const reading = w.seats.filter((s) => s.state === 'reading');
  const answering = w.seats.filter((s) => s.state === 'reacting').map((s) => s.name);
  const answered = w.turns.find((t) => t.id === w.reactingTo);
  const next = w.seats.find((s) => s.state === 'up-next');
  const others = (who: string) => names(w.seats.filter((s) => s.name !== who && s.state !== 'error').map((s) => s.name));
  const writer = w.seats.find((s) => s.agent === 'claude' && s.state !== 'error') ?? w.seats.find((s) => s.state !== 'error');
  const lastTurn = w.turns[w.turns.length - 1];
  const hasFollowUp = !!w.verdict && w.turns.some((t) => t.at > w.verdict!.at);
  const pauseText =
    w.pausedReason === 'round'
      ? `Paused after round ${w.round}. Add your input below, or click Continue.`
      : w.pausedReason === 'turn' && lastTurn
        ? `Paused after ${lastTurn.name}'s turn. Add your input below, or click Next turn / Continue.`
        : 'Paused. Add your input below, click Next turn for one seat, or Continue.';
  const text =
    w.status === 'done'
      ? hasFollowUp
        ? 'Follow-up finished. Keep talking below, or click Update verdict to revise the final route.'
        : 'The verdict is in. Keep talking to the council below, or carry the verdict on.'
      : w.status === 'verdict'
        ? `${writer?.name ?? 'One seat'} is writing the verdict from the whole debate.`
        : w.status === 'stopped'
          ? 'You ended this council.'
          : w.status === 'error'
            ? 'The council stopped on an error.'
            : w.status === 'paused'
              ? pauseText
              : w.round <= 1
                ? `Openings: every seat reads the code and writes its answer without seeing the others. ${w.seats.length - reading.length} of ${w.seats.length} done.`
                : answered && answering.length
                  ? `${names(answering)} can answer ${answered.name} now: agree, object, add something, or pass.${next ? ` Then ${next.name} speaks.` : ''}`
                  : talking
                    ? `${talking.name} has the floor. When it finishes, ${others(talking.name)} can answer it or pass.`
                    : 'Between turns.';
  const steps = [...Array.from({ length: w.rounds }, (_, i) => (i === 0 ? 'Openings' : `Round ${i + 1}`)), 'Verdict', ...(w.round > w.rounds ? ['Follow-up'] : [])];
  const at = w.round > w.rounds ? steps.length - 1 : w.status === 'verdict' || w.status === 'done' ? w.rounds : Math.max(0, w.round - 1);
  return (
    <div className={`cn-stagebar ${w.status}`}>
      <div className="cn-stagebar-left">
        <span className={`cn-state ${w.status}`}>
          <span className="cn-lamp" />
        </span>
        <span className="cn-now-t">{text}</span>
      </div>
      <div className="cn-track" aria-label="Debate progress">
        {steps.map((x, i) => {
          const done = i < at || (w.status === 'done' && i <= at);
          const cur = i === at && w.status !== 'done';
          return (
            <React.Fragment key={x}>
              {i > 0 && <span className={`cn-rail${done ? ' past' : ''}`} />}
              <span className={`cn-node${cur ? ' on' : done ? ' past' : ''}`}>
                <i />
                {x}
              </span>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

type Item = { key: string; at: number; t?: CouncilTurn; i?: Interjection; v?: true };

/** The debate in reading order, one card per turn with the answers it drew under it. New cards land at the end;
 * the view follows only while you are at the end (it scrolls to the new card's top), else a New button waits. */
function Thread({ w, colour, cOf, seatOf, onTrace, hand, handed }: { w: CouncilWire; colour: Colour; cOf: (s: Seat) => string | undefined; seatOf: (s: Seat) => SeatWire | undefined; onTrace: (t: CouncilTurn) => void; hand: (h: Parameters<typeof window.quill.councilHandoff>[0]) => void; handed?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const seen = useRef<string | undefined>(undefined);
  const [fresh, setFresh] = useState<string>();
  const items = useMemo(
    () =>
      [
        ...w.turns.map((t) => ({ key: `t${t.id}`, at: t.at, t })),
        ...w.interjections.map((i) => ({ key: `i${i.id}`, at: i.at, i })),
        ...(w.verdict ? [{ key: `v${w.verdict.at}`, at: w.verdict.at, v: true as const }] : []),
      ].sort((a, b) => a.at - b.at) as Item[],
    [w.turns, w.interjections, w.verdict],
  );
  const pending = w.seats.filter((s) => s.state === 'talking' || s.state === 'reading');
  const lastKey = items[items.length - 1]?.key;
  const answers = w.turns.reduce((n, t) => n + (t.reactions?.length ?? 0), 0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const isNew = lastKey !== seen.current;
    seen.current = lastKey;
    if (!atEnd.current) {
      if (isNew && lastKey) setFresh(lastKey);
      return;
    }
    if (isNew && lastKey) {
      const card = el.querySelector<HTMLElement>(`[data-k="${lastKey}"]`);
      if (card) return void el.scrollTo({ top: card.offsetTop - 8, behavior: glide() });
    }
    el.scrollTo({ top: el.scrollHeight, behavior: glide() });
  }, [lastKey, answers, pending.length, w.reactingTo]);
  const onScroll = () => {
    const el = box.current!;
    atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (atEnd.current) setFresh(undefined);
  };
  const jump = () => {
    const card = fresh && box.current?.querySelector<HTMLElement>(`[data-k="${fresh}"]`);
    if (card) box.current!.scrollTo({ top: card.offsetTop - 8, behavior: glide() });
    setFresh(undefined);
  };
  useEffect(() => {
    const onJump = (ev: Event) => {
      const seat = (ev as CustomEvent<Seat>).detail;
      const last = [...w.turns].reverse().find((t) => t.seat === seat);
      if (!last) return;
      const card = box.current?.querySelector<HTMLElement>(`[data-k="t${last.id}"]`);
      if (card) card.scrollIntoView({ behavior: glide(), block: 'start' });
    };
    window.addEventListener(JUMP_SEAT_EVENT, onJump);
    return () => window.removeEventListener(JUMP_SEAT_EVENT, onJump);
  }, [w.turns]);
  const freshName = fresh?.startsWith('v') ? 'the verdict' : w.turns.find((t) => `t${t.id}` === fresh)?.name;
  const roundLabel = (r: number) => (r === 1 ? 'Openings · written without seeing each other' : r > w.rounds ? `Follow-up ${r - w.rounds} · continuing with the council` : `Round ${r} · one at a time; after each turn the others may answer`);
  let round = 0;
  return (
    <div className="cn-threadwrap">
      <div className="cn-thread" ref={box} onScroll={onScroll}>
        {items.map((it) => {
          const head =
            it.t && it.t.round !== round ? (
              <div key={`r${it.t.round}`} className="cn-round">
                {roundLabel((round = it.t.round))}
              </div>
            ) : null;
          return (
            <React.Fragment key={it.key}>
              {head}
              {it.v && w.verdict ? (
                <div data-k={it.key}>
                  <VerdictCard w={w} colour={colour} seatOf={seatOf} hand={hand} handed={handed} />
                </div>
              ) : it.i ? (
                <div className="cn-card you" data-k={it.key}>
                  <span className="cn-you">You</span>
                  <span>{it.i.text}</span>
                </div>
              ) : (
                <TurnCard t={it.t!} k={it.key} colour={cOf(it.t!.seat)} w={w} cOf={cOf} onTrace={() => onTrace(it.t!)} />
              )}
            </React.Fragment>
          );
        })}
        {!items.length && w.round <= 1 && <div className="cn-round">Openings · written without seeing each other</div>}
        {pending.length > 0 && w.round > 1 && round < w.round && <div className="cn-round">{roundLabel(w.round)}</div>}
        {pending.map((s) => (
          <div key={s.seat} className="cn-card pending">
            <div className="cn-card-head">
              <AccountMark kind={s.agent} color={colour(s.agent, s.accountId)} size={16} />
              <b>{s.name}</b>
              <span className="cn-st work">{s.state === 'reading' ? 'Writing its opening' : 'Writing its turn'}</span>
              <span className="cn-grow" />
              <span className="cn-act">{s.activity ?? 'thinking'}</span>
            </div>
          </div>
        ))}
        {w.error && <div className="cn-err">{w.error}</div>}
      </div>
      {fresh && freshName && (
        <button className="cn-btn primary cn-fresh" onClick={jump}>
          New: {freshName === 'the verdict' ? freshName : `${freshName}'s turn`}
        </button>
      )}
    </div>
  );
}

function SeatTile({ s, w, colour, challenged }: { s: SeatWire; w: CouncilWire; colour?: string; challenged?: boolean }) {
  const mine = w.turns.filter((t) => t.seat === s.seat);
  const last = mine[mine.length - 1];
  const working = s.state === 'talking' || s.state === 'reacting' || (s.state === 'reading' && w.round > 1);
  const agreed = !!last?.agreed && !working;
  const tone = agreed ? 'ok' : STATE_TONE[s.state];
  const acct = s.name.match(/\(([^)]+)\)$/)?.[1];
  const style = { '--cn-c': colorSolid(colour) ?? 'var(--ink-3)', '--cn-edge': colorCss(colour, 90) ?? 'var(--line-3)' } as React.CSSProperties;
  return (
    <button
      type="button"
      className={`cn-tile${working ? ' on' : ''}${agreed ? ' agreed' : ''}${challenged && !working ? ' hit' : ''}`}
      style={style}
      onClick={() => jumpToSeat(s.seat)}
      title={last ? `Jump to ${s.name}'s latest turn` : s.name}
    >
      <div className="cn-tile-nm">
        <AccountMark kind={s.agent} color={colour} size={16} glow={working || agreed} />
        <b>{acct ? s.name.replace(/\s*\([^)]+\)$/, '') : s.name}</b>
        {acct && <span className="cn-acct">{acct}</span>}
        <span className="cn-grow" />
        <span className={`cn-pill ${challenged && !working ? 'err' : tone}`}>
          {challenged && !working ? 'Challenged' : working ? STATE_WORD[s.state] : agreed ? 'Agreed' : STATE_WORD[s.state]}
        </span>
      </div>
      <span className="cn-tile-hl">{s.activity && working ? s.activity : last?.headline || (s.state === 'error' ? 'No answer came back.' : 'Has not spoken yet.')}</span>
    </button>
  );
}

const TAKE_WORD: Record<Reaction['take'], string> = { AGREE: 'agrees', OBJECT: 'objects', ADD: 'adds', PASS: 'passes' };
const STANCE_TONE: Record<CouncilTurn['stance'], string> = {
  PROPOSAL: 'prop',
  CHALLENGE: 'err',
  REFINING: 'work',
  CONCEDING: 'ok',
  CONVERGING: 'ok',
  AGREE: 'ok',
  NOTE: 'dim',
};

/** One turn, whole: who, its stance and headline, the argument, takeaways, then the answers it drew. */
function TurnCard({ t, k, colour, w, cOf, onTrace }: { t: CouncilTurn; k: string; colour?: string; w: CouncilWire; cOf: (s: Seat) => string | undefined; onTrace: () => void }) {
  const said = (t.reactions ?? []).filter((r) => r.take !== 'PASS' && !r.error);
  const passed = (t.reactions ?? []).filter((r) => r.take === 'PASS' || r.error).map((r) => r.name);
  const waiting = w.reactingTo === t.id ? w.seats.filter((s) => s.state === 'reacting').map((s) => s.name) : [];
  const style = { '--cn-c': colorSolid(colour) ?? 'var(--ink-3)', '--cn-edge': colorCss(colour, 180) ?? 'var(--line-3)' } as React.CSSProperties;
  return (
    <div className={`cn-card${t.error ? ' err' : ''}`} data-k={k} style={style}>
      <div className="cn-card-head">
        <AccountMark kind={t.agent} color={colour} size={16} glow={t.agreed} />
        <b>{t.name}</b>
        <span className={`cn-pill ${t.agreed ? 'ok' : STANCE_TONE[t.stance]}`}>{STANCE_WORD[t.stance]}</span>
        {t.to.length > 0 && <span className="cn-to">&#8594; {t.to.join(', ')}</span>}
        <span className="cn-grow" />
        <button className="cn-link" onClick={onTrace}>
          {t.trace.length} step{t.trace.length === 1 ? '' : 's'}
        </button>
      </div>
      <div className="cn-card-hl">
        <Md text={t.headline} />
      </div>
      {t.body && (
        <div className="cn-card-body">
          <Prose text={t.body} />
        </div>
      )}
      {t.takeaways.length > 0 && (
        <ul className="cn-takeaways">
          {t.takeaways.map((x, i) => (
            <li key={i}>
              <Md text={x} />
            </li>
          ))}
        </ul>
      )}
      {(said.length > 0 || passed.length > 0 || waiting.length > 0) && (
        <div className="cn-answers">
          {said.map((r) => (
            <div key={r.seat} className="cn-answer">
              <AccountMark kind={r.agent} color={cOf(r.seat)} size={13} glow={false} />
              <span className={`cn-take ${r.take.toLowerCase()}`}>
                {r.name} {TAKE_WORD[r.take]}
              </span>
              <span className="cn-answer-t">
                <Md text={r.text} />
              </span>
            </div>
          ))}
          {waiting.length > 0 && <div className="cn-answer-dim">{names(waiting)} deciding whether to answer...</div>}
          {passed.length > 0 && <div className="cn-answer-dim">{names(passed)} passed.</div>}
        </div>
      )}
    </div>
  );
}

function VerdictCard({ w, colour, seatOf, hand, handed }: { w: CouncilWire; colour: Colour; seatOf: (s: Seat) => SeatWire | undefined; hand: (h: Parameters<typeof window.quill.councilHandoff>[0]) => void; handed?: string }) {
  const v = w.verdict!;
  return (
    <div className="cn-card verdict">
      <div className="cn-card-head">
        <span className="cn-label ok">Verdict</span>
        <span className="cn-acct">written by {seatOf(v.by)?.name ?? v.by}</span>
      </div>
      <div className="cn-card-hl big">
        <Md text={v.route} />
      </div>
      {v.body && (
        <div className="cn-card-body">
          <Prose text={v.body} />
        </div>
      )}
      <div className="cn-dissent">
        <span className="cn-label">Dissent</span>
        {v.dissent.length ? (
          <ul>
            {v.dissent.map((d, i) => (
              <li key={i}>
                <Md text={d} />
              </li>
            ))}
          </ul>
        ) : (
          <span className="cn-dim">None: every seat signed.</span>
        )}
      </div>
      <div className="cn-actions">
        {w.seats.map((s) => (
          <button key={s.seat} className="cn-btn" onClick={() => hand({ kind: 'session', seat: s.seat })}>
            <AccountMark kind={s.agent} color={colour(s.agent, s.accountId)} size={12} />
            Start a session on {s.name}
          </button>
        ))}
        {handed && <span className="cn-hint">{handed}</span>}
      </div>
    </div>
  );
}

function PointRow({ p, w, cOf }: { p: CouncilPoint; w: CouncilWire; cOf: (s: Seat) => string | undefined }) {
  const against = p.stands.filter((s) => s.stand === 'against').map((s) => w.seats.find((x) => x.seat === s.seat)?.name ?? s.seat);
  return (
    <div className="cn-point">
      <span className="cn-point-t">
        <Md text={p.text} />
      </span>
      <span className="cn-who">
        {p.stands.map((s) => {
          const c = colorSolid(cOf(s.seat)) ?? 'var(--ink-3)';
          const name = w.seats.find((x) => x.seat === s.seat)?.name ?? s.seat;
          return <i key={s.seat} className={s.stand} title={`${name}: ${s.stand === 'backs' ? 'backs it' : s.stand === 'against' ? 'argues against' : 'has not said'}`} style={s.stand === 'backs' ? { background: c, boxShadow: `0 0 5px ${c}` } : undefined} />;
        })}
      </span>
      {against.length > 0 && <span className="cn-disputed">{names(against)} {against.length === 1 ? 'argues' : 'argue'} against</span>}
    </div>
  );
}

/** A session's council tool call (/council), drawn like a sub-agent: the question, live while the room sits (each
 *  seat's state and what it is doing, the round), the verdict once it lands; click to open the Council screen. */
export function CouncilCallRow({ c }: { c: ToolCall }) {
  const { wire: w } = useCouncilStore();
  const flat = (x: string) => x.replace(/\s+/g, ' ').trim();
  const mine = w && c.arg && flat(w.question).startsWith(flat(c.arg).replace(/\.\.\.$/, '').slice(0, 60)) ? w : undefined;
  const running = c.status === 'running';
  const open = () => window.dispatchEvent(new Event(SHOW_COUNCIL));
  const stage = !mine
    ? undefined
    : mine.status === 'verdict'
      ? 'writing the verdict'
      : mine.status === 'paused'
        ? 'paused'
        : mine.status === 'done'
          ? 'verdict in'
          : mine.round <= 1
            ? 'openings'
            : `round ${mine.round} of ${mine.rounds}`;
  const result = c.result?.summary?.split('\n').find((l) => l.startsWith('Council verdict:'));
  return (
    <div
      className={`cli-tool agent-row cn-call st-${running ? 'running' : c.status === 'ok' ? 'ok' : 'error'}`}
      role="button"
      tabIndex={0}
      title="Open the council"
      onClick={open}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && (e.preventDefault(), open())}
    >
      <CallHead
        label="Council"
        arg={c.arg}
        lamp={running ? 'working' : c.status === 'ok' ? 'done' : 'error'}
        right={mine && running ? <span className="cli-agent-ro"><Ro text={`${mine.seats.length} seats`} /> {'·'} {stage}</span> : undefined}
      />
      <div className="cli-out dim">
        <span className="elbow" aria-hidden="true">{'⎿'}</span>
        <div className="cli-out-body">
          {mine && running ? (
            mine.seats.map((s) => (
              <div key={s.seat} className="agent-step">
                {s.name}: {STATE_WORD[s.state].toLowerCase()}
                {s.activity && (s.state === 'talking' || s.state === 'reading' || s.state === 'reacting') ? ` · ${s.activity}` : ''}
              </div>
            ))
          ) : running ? (
            <div className="agent-step">Convening{'…'}</div>
          ) : mine?.verdict ? (
            <div className="agent-step">Verdict: {mine.verdict.route}</div>
          ) : result ? (
            <div className="agent-step">{result.replace('Council verdict:', 'Verdict:')}</div>
          ) : (
            <div className="agent-step">{c.result?.summary?.split('\n')[0] ?? 'Ended'}</div>
          )}
          <div className="cli-more">click to open the council</div>
        </div>
      </div>
    </div>
  );
}

