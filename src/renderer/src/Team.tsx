/*
 * Teams in the window (docs/systems/orchestration.md): Details' Coordinating unit (`TeamUnit`: may it orchestrate, who
 * works with this session and what to do about each, Pair, Stop all, the team note), the reply's Send to key
 * (`SendToKey`) with its menu (`SendToHost`, one per window), and the right-click menu's Pair with list (`PairList`).
 */
import React, { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { LaneSummary, LanesWire } from '../../main/index';
import type { TeamEvent } from '../../main/wire';
import type { Goal } from '../../core/goal';
import { engineLabel } from '../../core/tools';
import { eventOf, linkInfo, type LinkInfo, MAX_PEER_HOPS, MAX_WATCH_WAKES, TEAM_NOTE_CAP } from '../../core/orchestration';
import { DraftLane } from './Draft';
import { SetGoalKey, Standards } from './Goals';
import { focusSession } from './instant';
import { MenuGroup, MenuItem, MenuPick, RackMenu } from './RackMenu';

/** Show the Orchestration view (Orchestration.tsx), on the team of the session named in `detail`. */
export const SHOW_TEAM = 'quill:team-show';
export const showTeam = (id?: string) => window.dispatchEvent(new CustomEvent<string | undefined>(SHOW_TEAM, { detail: id }));
/** Show a session beside the one you are in (App). */
export const BESIDE_EVENT = 'quill:beside';
export const openBeside = (id: string) => window.dispatchEvent(new CustomEvent<string>(BESIDE_EVENT, { detail: id }));

export const engineName = (l: LaneSummary) => engineLabel(l.engine ?? 'claude');
export const Lamp = ({ l }: { l: LaneSummary }) => <span className={`hf-lamp orch-lamp ${l.status}`} aria-hidden="true" />;
/** Linked with it: its worker, its orchestrator or a peer. */
const isLinked = (me: LaneSummary | undefined, l: LaneSummary) => !!me && (l.orchestratorId === me.id || me.orchestratorId === l.id || !!me.peers?.some((p) => p.id === l.id));
/** The other open sessions, the linked ones first. */
const othersOf = (L: Pick<LanesWire, 'lanes'>, id: string) => {
  const me = L.lanes.find((l) => l.id === id);
  const rest = L.lanes.filter((l) => l.id !== id);
  return { me, linked: rest.filter((l) => isLinked(me, l)), open: rest.filter((l) => !isLinked(me, l) && !l.following) };
};

// ---------------------------------------------------------------- Send to

type SendAsk = { laneId: string; text: string; x: number; y: number };
const SEND_TO = 'quill:send-to';
/** The open sessions, for the memoised parts that are not given them (replies, rail rows): SendToHost keeps it. */
let lanesNow: LaneSummary[] = [];
let eventsNow: TeamEvent[] = [];
let goalsNow: Goal[] = [];
const subs = new Set<() => void>();
const listen = (f: () => void) => (subs.add(f), () => void subs.delete(f));
export const useOpenLanes = () => useSyncExternalStore(listen, () => lanesNow);
/** One plain value of theirs: redraws only when it changes. */
export const useLanesPick = <T extends string | number | boolean | undefined>(pick: (lanes: LaneSummary[]) => T) => useSyncExternalStore(listen, () => pick(lanesNow));
export const useTeamEvents = () => useSyncExternalStore(listen, () => eventsNow);
export const useGoals = () => useSyncExternalStore(listen, () => goalsNow);

// ---------------------------------------------------------------- links in the rail

let hot: ReadonlySet<string> = new Set();
const hotSubs = new Set<() => void>();
const setHot = (ids: string[]) => ((hot = new Set(ids)), hotSubs.forEach((f) => f()));
/** The rail row under the pointer lights the rows it is linked with; `on`: this one is lit. */
export function useTeamHover(id: string, ids: string) {
  const on = useSyncExternalStore((f) => (hotSubs.add(f), () => void hotSubs.delete(f)), () => hot.has(id));
  // A row that goes (closed, folded) while the pointer is on it gets no leave.
  useEffect(() => () => void (ids && setHot([])), []);
  return { on, bind: ids ? { onPointerEnter: () => setHot([id, ...ids.split(' ')]), onPointerLeave: () => setHot([]) } : {} };
}
const ROLE_TAG: Record<LinkInfo['role'], string> = { Lead: 'Lead', Worker: 'Wrk', Peer: 'Peer', Watching: 'Watch', Watched: 'Watch' };
/** A linked session's plate in the rail: a lamp (lit while something is going on between them, amber while its watches
 *  are held) and its role; a lead's says how many it is linked with past one. */
export const LinkMark = ({ role = 'Peer', n, tone, title }: { role?: LinkInfo['role']; n: number; tone: LinkInfo['tone']; title: string }) => (
  <span className={`rl-link ${tone}`} title={title} aria-label={title}>
    <i aria-hidden="true" />
    {ROLE_TAG[role]}{role === 'Lead' && n > 1 && ` ${n}`}
  </span>
);
/** The same on a tile of the collapsed rail: an LED bar on its right edge (the tile's label and hover card say it). */
export const LinkBar = ({ tone, title }: { tone: LinkInfo['tone']; title: string }) => <span className={`sw-link-bar ${tone}`} title={title} aria-hidden="true" />;

/** 'Send to' on a reply, while another session is open. */
export function SendToKey({ text }: { text: string }) {
  const laneId = useContext(DraftLane);
  const on = useSyncExternalStore(listen, () => lanesNow.length > 1);
  if (!on || !laneId) return null;
  return (
    <button
      className="chip"
      aria-haspopup="menu"
      title="Send this reply to another open session"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        window.dispatchEvent(new CustomEvent<SendAsk>(SEND_TO, { detail: { laneId, text, x: r.left, y: r.bottom + 4 } }));
      }}
    >
      Send to
    </button>
  );
}

const NO_EVENTS: TeamEvent[] = [];
const NO_GOALS: Goal[] = [];
export function SendToHost({ L }: { L: LanesWire }) {
  const [ask, setAsk] = useState<SendAsk>();
  const [watch, setWatch] = useState(false);
  useEffect(() => {
    lanesNow = L.lanes;
    eventsNow = L.teamEvents ?? NO_EVENTS;
    goalsNow = L.goals ?? NO_GOALS;
    subs.forEach((f) => f());
  }, [L.lanes, L.teamEvents, L.goals]);
  useEffect(() => {
    const open = (e: Event) => (setWatch(false), setAsk((e as CustomEvent<SendAsk>).detail));
    window.addEventListener(SEND_TO, open);
    return () => window.removeEventListener(SEND_TO, open);
  }, []);
  if (!ask) return null;
  const { me, linked, open } = othersOf(L, ask.laneId);
  if (!me) return null;
  const send = (to: LaneSummary) => {
    setAsk(undefined);
    void window.quill.sendToSession(ask.laneId, to.id, ask.text, watch);
  };
  const row = (l: LaneSummary) => (
    <MenuItem key={l.id} label={<span className="team-pick"><Lamp l={l} /><span className="ellipsis">{l.name}</span></span>} keys={engineName(l)} title={`${watch ? 'Send it, and wake this session when that one is done' : 'Send it'}${l.status === 'working' ? '; it waits for the running turn' : ''}`} onClick={() => send(l)} />
  );
  return (
    <RackMenu at={ask} name="Send to" label="Send this reply to a session" onClose={() => setAsk(undefined)}>
      <MenuPick label="What happens after" of={[['send', 'Send'], ['watch', 'Send & watch']]} at={watch ? 'watch' : 'send'} onPick={(v) => setWatch(v === 'watch')} />
      {watch && <div className="rk-note">Wakes this session when that one is done</div>}
      {linked.length > 0 && <MenuGroup label="Paired" />}
      {linked.map(row)}
      {open.length > 0 && <MenuGroup label={linked.length ? 'Other sessions' : 'Sessions'} />}
      {open.map(row)}
    </RackMenu>
  );
}

// ---------------------------------------------------------------- pairing

const PAIR_AS: ['worker' | 'peer' | 'watch', string, string][] = [
  ['worker', 'Worker', 'This session may message, stop and check it without asking'],
  ['peer', 'Peer', 'The two may message each other, a few times per prompt of yours'],
  ['watch', 'Watch', 'This session is woken when it finishes, fails or needs you'],
];
/** + Pair session, from Details and the Orchestration view. */
export function PairMenu({ L, id, at, onClose }: { L: Pick<LanesWire, 'lanes'>; id: string; at: { x: number; y: number }; onClose: () => void }) {
  const { me, linked, open } = othersOf(L, id);
  const [as, setAs] = useState<'worker' | 'peer' | 'watch'>(me?.orchestratorId ? 'peer' : 'worker');
  const can = [...linked, ...open].filter((l) => (as === 'watch' ? !me?.watching?.some((w) => w.id === l.id) : as === 'peer' ? !me?.peers?.some((p) => p.id === l.id) : l.orchestratorId !== id));
  return (
    <RackMenu at={at} name="Pair" label="Pair with a session" onClose={onClose}>
      {me && <div className="rk-note team-as">Pair {me.name} with</div>}
      <MenuPick label="Pair as" of={PAIR_AS.map(([v, word]) => [v, word])} at={as} onPick={setAs} />
      <div className="rk-note team-as">{PAIR_AS.find(([v]) => v === as)![2]}</div>
      <MenuGroup label="Session" />
      {!can.length && <div className="rk-note">No other session to pick</div>}
      {can.map((l) => (
        <MenuItem key={l.id} label={<span className="team-pick"><Lamp l={l} /><span className="ellipsis">{l.name}</span></span>} keys={engineName(l)} onClick={() => (onClose(), void window.quill.pairSessions(id, l.id, as))} />
      ))}
    </RackMenu>
  );
}

/** The right-click menu's Pair with list (SessionMenu.tsx): a click pairs as peers, or unpairs. */
export function PairList({ l, onDone }: { l: LaneSummary; onDone: () => void }) {
  const lanes = useOpenLanes();
  return (
    <div className="team-pairs">
      {lanes.filter((x) => x.id !== l.id && !x.following).map((x) => {
        const on = isLinked(l, x);
        return (
          <button
            key={x.id}
            className="smenu-item"
            role="menuitem"
            title={on ? `End the link between ${l.name} and ${x.name}` : `${l.name} and ${x.name} work together: they may message each other and share a note`}
            onClick={() => {
              if (on) window.quill.unpairSessions(l.id, x.id);
              else void window.quill.pairSessions(l.id, x.id, 'peer');
              onDone();
            }}
          >
            <Lamp l={x} />
            <span className="ellipsis">{x.name}</span>
            {on && <span className="rk-key">Unpair</span>}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- the unit

/** The team's note: agents append to it, you edit it here. Saved on leaving it or Ctrl Enter; Esc puts it back. What
 *  agents add while you type is kept (`base`: the text your edit started from). */
export function TeamNote({ laneId, note }: { laneId: string; note: string }) {
  const [open, setOpen] = useState(true);
  const [text, setText] = useState(note);
  const base = useRef<string>(undefined);
  const now = useRef(text);
  now.current = text;
  useEffect(() => {
    if (base.current === undefined) setText(note);
  }, [note]);
  const keep = () => {
    if (base.current !== undefined && now.current.trim() !== base.current.trim()) window.quill.setTeamNote(laneId, now.current, base.current);
    base.current = undefined;
  };
  // Another session shown while you type: what you wrote is kept.
  useEffect(() => keep, []);
  return (
    <div className="team-note">
      <button className="team-note-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="dn-label">Team note</span>
        <span className="team-note-n">{note ? (open ? 'hide' : `${note.split('\n').length} lines`) : open ? '' : 'empty'}</span>
      </button>
      {open && (
        <textarea
          className="df-note team-note-t"
          value={text}
          maxLength={TEAM_NOTE_CAP}
          rows={2}
          spellCheck={false}
          placeholder="Guidelines, contracts, findings: every session in the team reads this"
          aria-label="Team note"
          title="Shared by the sessions in this team; they add to it too. Saved when you leave it, or Ctrl Enter"
          onFocus={() => void (base.current ??= note)}
          onChange={(e) => setText(e.currentTarget.value)}
          onBlur={() => {
            const wrote = base.current !== undefined && now.current.trim() !== base.current.trim();
            keep();
            if (!wrote) setText(note);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              base.current = undefined;
              setText(note);
            } else if (!(e.key === 'Enter' && e.ctrlKey)) return e.stopPropagation();
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.blur();
          }}
        />
      )}
    </div>
  );
}

export type TeamKey = { label: string; title: string; run: () => void; bad?: boolean };
/** What a session is to `me`, and what you can do about it from there. */
export function linkRow(me: LaneSummary, l: LaneSummary, beside: (id: string) => void): { role: string; keys: TeamKey[] } {
  const wt = l.worktree;
  const boss = l.id === me.orchestratorId;
  const worker = l.orchestratorId === me.id;
  const isPeer = !!me.peers?.some((p) => p.id === l.id);
  const watching = !!me.watching?.some((w) => w.id === l.id);
  return {
    role: `${boss ? 'Lead' : worker ? 'Worker' : isPeer ? 'Peer' : 'Watching'}${watching && (boss || worker || isPeer) ? ', watching' : ''}${watching && me.watchPaused ? ', paused' : ''}`,
    keys: [
      { label: 'Split', title: `Show ${l.name} beside this session`, run: () => beside(l.id) },
      ...(l.status === 'working' && !boss ? [{ label: 'Stop', title: `Stop ${l.name}'s turn`, run: () => window.quill.interrupt(l.id), bad: true }] : []),
      ...(worker && l.status !== 'working' && l.status !== 'waiting' && wt?.ahead && !wt.merged ? [{ label: 'Merge', title: `Merge ${wt.branch} into ${wt.into}, then close ${l.name}`, run: () => void window.quill.mergeWorktree(l.id) }] : []),
      ...(watching ? [{ label: 'Unwatch', title: `${l.name} no longer wakes ${me.name}`, run: () => window.quill.unwatchSession(me.id, l.id) }] : []),
      ...(boss || worker || isPeer ? [{ label: 'Unlink', title: `End the link between ${me.name} and ${l.name}; both stay open`, run: () => window.quill.unpairSessions(me.id, l.id) }] : []),
    ],
  };
}
/** What a session is doing, for its row. */
export const stepOf = (l: LaneSummary) => (l.status === 'working' ? l.now ?? 'working' : l.status === 'waiting' ? 'needs you' : l.worktree?.ahead && !l.worktree.merged ? `${l.worktree.ahead} ahead` : l.status);

/** How much of the budgets that end agent-to-agent traffic is used, and Resume once one held it. */
export function TeamBudget({ l }: { l: LaneSummary }) {
  const spent = (l.peerHops ?? 0) >= MAX_PEER_HOPS;
  if (!l.watchWakes && !l.watchPaused && !l.peerHops) return null;
  return (
    <div className="team-caps">
      {(!!l.watchWakes || l.watchPaused) && <span className={l.watchPaused ? 'warn' : undefined} title={`How often sessions it watches woke it since your last prompt; it stops at ${MAX_WATCH_WAKES}`}>{l.watchPaused ? 'Watches paused' : 'Wakes'} <b>{l.watchWakes ?? 0}/{MAX_WATCH_WAKES}</b></span>}
      {!!l.peerHops && <span className={spent ? 'warn' : undefined} title={`Messages agents in this team sent each other since your last prompt; they stop at ${MAX_PEER_HOPS}`}>Peer msgs <b>{l.peerHops}/{MAX_PEER_HOPS}</b></span>}
      {(l.watchPaused || spent) && <button className="df-x" title="Start both counts over, as a prompt of yours does" onClick={() => window.quill.resumeWatches(l.id)}>Resume</button>}
    </div>
  );
}

const hm = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const EVENT_WORD: Record<TeamEvent['kind'], string> = { message: 'Message', watch: 'Watch', spawn: 'Start', link: 'Link', unlink: 'Unlink', note: 'Note', stop: 'Stop', budget: 'Limit', goal: 'Goal' };
/** One line of the feed: when, what, between whom; a name opens that session. `me`: seen from it, only the partner is named. */
export const TeamEventRow = React.memo(function TeamEventRow({ e, me, open }: { e: TeamEvent; me?: string; open: (id: string) => void }) {
  const [more, setMore] = useState(false);
  const name = (id: string | undefined, word: string) =>
    id ? <button className="team-ev-who" title={`Open ${word}`} onClick={() => open(id)}>{word}</button> : <span className="team-ev-who">{word}</span>;
  const long = !!e.detail && e.detail.replace(/\s+/g, ' ').trim() !== e.summary;
  const out = me && e.fromId === me;
  return (
    <div className={`team-ev ${e.tone ?? ''}`}>
      <span className="team-ev-at">{hm(e.at)}</span>
      <span className="team-ev-kind">{EVENT_WORD[e.kind]}</span>
      <div className="team-ev-body">
        <div className="team-ev-line">
          {me && (out || e.toId === me) ? (
            <>{out ? (e.to ? <>to {name(e.toId, e.to)}</> : null) : <>from {name(e.fromId, e.from)}</>}</>
          ) : (
            <>{name(e.fromId, e.from)}{e.to && <><i aria-label="to">{'\u203a'}</i>{name(e.toId, e.to)}</>}</>
          )}
        </div>
        <div className={`team-ev-sum${more ? '' : ' cut'}`}>{more && long ? e.detail : e.summary}</div>
        {long && <button className="team-ev-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Less' : 'More'}</button>}
      </div>
    </div>
  );
});

/** Details' Coordinating unit. */
export function TeamUnit({ me, onBeside }: { me: LaneSummary; onBeside: (id: string) => void }) {
  // Every open session: Details itself is handed only this one's team.
  const lanes = useOpenLanes();
  const L = { lanes };
  const mine = useTeamEvents().filter((e) => eventOf({ fromId: e.fromId, toId: e.toId }, new Set([me.id]))).slice(-3).reverse();
  const [pairAt, setPairAt] = useState<{ x: number; y: number }>();
  const id = me.id;
  const watched = new Set(me.watching?.map((w) => w.id));
  const { linked } = othersOf(L, id);
  const rank = (l: LaneSummary) => (l.id === me.orchestratorId ? 0 : l.orchestratorId === id ? 1 : 2);
  const rows = [...linked].sort((a, b) => rank(a) - rank(b)).concat(L.lanes.filter((l) => watched.has(l.id) && !linked.some((x) => x.id === l.id)));
  const team = me.teamId ? L.lanes.filter((l) => l.teamId === me.teamId) : [];
  const note = L.lanes.find((l) => l.id === (me.teamId ?? id))?.teamNote ?? '';
  const busy = team.some((l) => l.id !== id && (l.status === 'working' || l.status === 'waiting'));
  const many = L.lanes.length > 1;
  return (
    <>
      <div className="df-line">
        <button
          className="df-row"
          role="switch"
          aria-checked={!!me.allowOrchestration}
          title={me.allowOrchestration ? 'It starts sessions and messages them without asking you' : 'It asks you before it starts a session or messages one that is not paired with it'}
          onClick={() => window.quill.setOrchestration(id, !me.allowOrchestration)}
        >
          <span className="df-main">Orchestrate</span>
          <span className="df-v"><span className={`df-onoff${me.allowOrchestration ? ' df-on' : ''}`}>{me.allowOrchestration ? 'on' : 'asks first'}<span className={`hf-lamp ${me.allowOrchestration ? 'lit' : 'off'}`} /></span></span>
        </button>
      </div>
      <TeamBudget l={me} />
      {rows.map((l) => {
        const { role, keys } = linkRow(me, l, onBeside);
        const at = stepOf(l);
        return (
          <div key={l.id} className="team-row">
            <button className="df-row" data-drow={`orch:${l.id}`} title={`${l.name} \u00b7 ${engineName(l)} \u00b7 ${at}${l.worktree ? `\n${l.worktree.branch}` : ''}\nOpen it`} onClick={() => focusSession(l.id)}>
              <Lamp l={l} />
              <span className="df-main">{l.name}</span>
              <span className="df-v">{at}</span>
            </button>
            <div className="team-keys">
              <span className="team-eng">{engineName(l)}</span>
              <span className="team-role">{role}{l.teamRole ? ` \u00b7 ${l.teamRole}` : ''}</span>
              {keys.map((k) => (
                <button key={k.label} className={`df-x${k.bad ? ' bad' : ''}`} title={k.title} onClick={k.run}>{k.label}</button>
              ))}
            </div>
          </div>
        );
      })}
      {mine.length > 0 && (
        <div className="team-recent">
          <div className="dn-label">Recent handoffs</div>
          {mine.map((e) => <TeamEventRow key={e.id} e={e} me={me.id} open={focusSession} />)}
        </div>
      )}
      <div className="dg-keys">
        <SetGoalKey laneId={id} />
        {many && (
          <button
            className="df-x"
            aria-haspopup="menu"
            title="Pair another open session with this one, as a worker or a peer, or watch it"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setPairAt({ x: r.left, y: r.bottom + 4 });
            }}
          >
            + Pair session
          </button>
        )}
        {busy && (
          <button className="df-x bad team-stop" title={`Stop every turn in this team (${team.map((l) => l.name).join(', ')}) and hold watches and messages between them until you write again`} onClick={() => window.quill.stopTeam(id)}>
            Stop all
          </button>
        )}
        {many && <button className="df-x" title="Every team, what they do and what they said to each other" onClick={() => showTeam(id)}>Open view</button>}
      </div>
      {(note || team.length > 1) && <TeamNote key={me.teamId ?? id} laneId={id} note={note} />}
      <Standards laneId={id} />
      {pairAt && <PairMenu L={L} id={id} at={pairAt} onClose={() => setPairAt(undefined)} />}
    </>
  );
}
