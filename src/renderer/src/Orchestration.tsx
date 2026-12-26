/*
 * The Orchestration view (View > Orchestration, the rail's Team key; docs/systems/orchestration.md): every open session in
 * its team on the left, with what each may do and a prompt for any of them; what they did with each other and the team's
 * note on the right. One row's parts, the feed's lines and the budgets are Details' own (Team.tsx).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { LaneSummary, LanesWire } from '../../main/index';
import { eventOf, linkInfo, teamGroups } from '../../core/orchestration';
import { GoalCard, SetGoalKey, Standards } from './Goals';
import { Ico } from './icons';
import { engineName, Lamp, linkRow, PairMenu, SHOW_TEAM, stepOf, TeamBudget, TeamEventRow, TeamNote, type TeamKey as RowKey } from './Team';
import { BackToSessions } from './ui';

export const OPEN_TEAM = 'quill:team-toggle';
let shown = false;
export const teamShown = () => shown;
/** The session whose team the view was asked for (Details' Open view). */
let wanted: string | undefined;

/** App's side: OPEN_TEAM toggles the view, SHOW_TEAM shows it on one session's team. */
export function useTeamSwitch<V extends string>(view: V, setView: (v: V) => void) {
  const live = useRef({ view, setView });
  live.current = { view, setView };
  shown = view === 'team';
  useEffect(() => {
    const toggle = () => ((wanted = undefined), live.current.setView((live.current.view === 'team' ? 'lanes' : 'team') as V));
    const show = (e: Event) => ((wanted = (e as CustomEvent<string | undefined>).detail), live.current.setView('team' as V));
    window.addEventListener(OPEN_TEAM, toggle);
    window.addEventListener(SHOW_TEAM, show);
    return () => (window.removeEventListener(OPEN_TEAM, toggle), window.removeEventListener(SHOW_TEAM, show));
  }, []);
}

/** The rail's Team key, while there is another session to work with. */
export const TeamKey = React.memo(function TeamKey({ lanes, strip }: { lanes: LaneSummary[]; strip?: boolean }) {
  if (lanes.length < 2) return null;
  const links = lanes.flatMap((l) => linkInfo(lanes, l.id) ?? []);
  const paused = links.some((i) => i.tone === 'paused');
  const n = links.length;
  return (
    <button
      className={`${strip ? 'strip-btn sw-team' : 'pk-k rl-key'}${n ? '' : ' dim'}${shown ? ' on' : ''}`}
      aria-label={strip ? `Orchestration, ${n} linked` : undefined}
      tabIndex={-1}
      onClick={() => window.dispatchEvent(new Event(OPEN_TEAM))}
      title={`Orchestration: which sessions work together${n ? `, ${n} linked` : ''}${paused ? ', watches paused' : ''}`}
    >
      {strip ? (
        <>
          <Ico n="agents" />
          {n > 0 && <span className={`sw-badge${paused ? ' warn' : ''}`}>{n}</span>}
        </>
      ) : (
        <>
          <span className="rl-key-top">
            <span className={`hf-lamp ${paused ? 'warn' : n ? 'lit' : 'off'}`} aria-hidden="true" />
            {n > 0 && <span className="rl-key-n">{n}</span>}
          </span>
          <span className="pk-g">Team</span>
        </>
      )}
    </button>
  );
});

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

type RowProps = { l: LaneSummary; lead?: LaneSummary; lanes: LaneSummary[]; open: (id: string) => void; beside: (id: string) => void; onPair: (id: string, el: HTMLElement) => void };
/** One session: its lamp, name, agent, link and step, its watches and peers as chips, and its keys. */
function SessionRow({ l, lead, lanes, open, beside, onPair }: RowProps) {
  const child = lead && lead !== l;
  const info = linkInfo(lanes, l.id);
  const r = child ? linkRow(lead, l, beside) : undefined;
  const linkedToLead = child && (l.orchestratorId === lead.id || !!lead.peers?.some((p) => p.id === l.id));
  const role = child && linkedToLead ? r!.role : info?.role === 'Lead' ? 'Lead' : info && info.role !== 'Worker' ? info.role : undefined;
  const keys: RowKey[] = [
    { label: 'Open', title: `Go to ${l.name}`, run: () => open(l.id) },
    ...(child && linkedToLead
      ? r!.keys.filter((k) => k.label !== 'Unwatch')
      : [
          { label: 'Split', title: `Show ${l.name} beside the session you are in`, run: () => beside(l.id) },
          ...(l.status === 'working' ? [{ label: 'Stop', title: `Stop ${l.name}'s turn`, run: () => window.quill.interrupt(l.id), bad: true }] : []),
        ]),
  ];
  // The link to the lead is the tree itself; a peer of a peer is said.
  const peers = l.peers?.filter((p) => p.id !== lead?.id || !child) ?? [];
  return (
    <div className={`orc-row${child ? ' child' : ''}`} data-orc={l.id}>
      <div className="orc-line">
        <Lamp l={l} />
        <button className="orc-name" title={`Go to ${l.name}`} onClick={() => open(l.id)}>{l.name}</button>
        <span className="team-eng">{engineName(l)}</span>
        {role && <span className="orc-role">{role.replace(/, watching.*/, '')}{l.teamRole ? ` \u00b7 ${l.teamRole}` : ''}</span>}
        <span className={`orc-step ${l.status}`} title={l.status === 'waiting' ? l.waitingSummary : l.gist}>{stepOf(l)}</span>
      </div>
      {(peers.length > 0 || l.watching) && (
        <div className="orc-chips">
          {peers.length > 0 && <span className="orc-chip">peer of {peers.map((p) => p.name).join(', ')}</span>}
          {l.watching?.map((w) => (
            <span key={w.id} className={`orc-chip watch${l.watchPaused ? ' paused' : ''}`}>
              watching {w.name}{l.watchPaused ? ', paused' : ''}
              <button title={`${w.name} no longer wakes ${l.name}`} onClick={() => window.quill.unwatchSession(l.id, w.id)}>Unwatch</button>
            </span>
          ))}
        </div>
      )}
      <TeamBudget l={l} />
      <div className="orc-keys">
        {keys.map((k) => <button key={k.label} className={`df-x${k.bad ? ' bad' : ''}`} title={k.title} onClick={k.run}>{k.label}</button>)}
        {!child && lanes.length > 1 && <button className="df-x" aria-haspopup="menu" title={`Pair ${l.name} with another session, or have it watch one`} onClick={(e) => onPair(l.id, e.currentTarget)}>Pair</button>}
      </div>
    </div>
  );
}

/** A prompt of yours for one session or several, without going to each. */
function Dispatch({ lanes, first }: { lanes: LaneSummary[]; first?: string }) {
  const [text, setText] = useState('');
  const [to, setTo] = useState<string[]>(first ? [first] : []);
  const [sent, setSent] = useState('');
  useEffect(() => setTo(first ? [first] : []), [first]);
  const can = lanes.filter((l) => !l.following);
  const picked = can.filter((l) => to.includes(l.id));
  const send = () => {
    if (!text.trim() || !picked.length) return;
    // Queued behind a running turn, as Send to does: a prompt from here should not cut into one you are not looking at.
    for (const l of picked) window.quill.send(l.id, text.trim(), true);
    setSent(`Sent to ${picked.map((l) => l.name).join(', ')}`);
    setText('');
  };
  if (!can.length) return null;
  return (
    <div className="orc-send">
      <div className="orc-to" role="group" aria-label="Send to">
        <span className="dn-label">Prompt</span>
        {can.map((l) => (
          <button key={l.id} className="orc-pill" aria-pressed={to.includes(l.id)} onClick={() => setTo((x) => (x.includes(l.id) ? x.filter((i) => i !== l.id) : [...x, l.id]))}>
            <Lamp l={l} />{l.name}
          </button>
        ))}
      </div>
      <div className="orc-box">
        <textarea
          value={text}
          rows={2}
          aria-label="Prompt for the picked sessions"
          placeholder={picked.length ? `Tell ${picked.length === 1 ? picked[0].name : plural(picked.length, 'session')} what to do` : 'Pick a session above'}
          onChange={(e) => (setText(e.currentTarget.value), setSent(''))}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), send());
            else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), e.currentTarget.blur());
          }}
        />
        <button className="df-x" disabled={!text.trim() || !picked.length} title="Send (Enter); a session at work gets it after its turn" onClick={send}>Send</button>
      </div>
      <div className="orc-sent" role="status">{sent}</div>
    </div>
  );
}

export function OrchestrationView({ L, open, beside }: { L: LanesWire; open: (id: string) => void; beside: (id: string) => void }) {
  const { lanes } = L;
  const { teams, loose } = useMemo(() => teamGroups(lanes), [lanes]);
  const [team, setTeam] = useState<string>();
  const [pair, setPair] = useState<{ id: string; x: number; y: number }>();
  useEffect(() => {
    const go = () => setTeam(wanted && lanes.find((l) => l.id === wanted)?.teamId);
    go();
    window.addEventListener(SHOW_TEAM, go);
    return () => window.removeEventListener(SHOW_TEAM, go);
  }, []);
  // A team that ended is no filter.
  const only = teams.find((t) => t.id === team);
  const shownTeams = only ? [only] : teams;
  const inTeams = shownTeams.flatMap((t) => [t.lead, ...t.rows]);
  const scope = only ? inTeams : lanes;
  const n = (s: LaneSummary['status']) => scope.filter((l) => l.status === s).length;
  const linked = scope.filter((l) => linkInfo(lanes, l.id)).length;
  const watches = scope.reduce((k, l) => k + (l.watchPaused ? 0 : (l.watching?.length ?? 0)), 0);
  const goals = (L.goals ?? []).filter((g) => scope.some((l) => l.id === g.leadId));
  const busy = shownTeams.filter((t) => [t.lead, ...t.rows].some((l) => l.status === 'working' || l.status === 'waiting'));
  const events = useMemo(() => {
    const all = [...(L.teamEvents ?? [])].reverse();
    if (!only) return all;
    const ids = new Set([only.lead, ...only.rows].map((l) => l.id));
    return all.filter((e) => eventOf(e, ids));
  }, [L.teamEvents, only]);
  const pairAt = (id: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setPair({ id, x: r.left, y: r.bottom + 4 });
  };
  const from = only?.lead.id ?? (lanes.some((l) => l.id === L.focused) ? L.focused : lanes[0]?.id);
  const row = { lanes, open, beside, onPair: pairAt };
  return (
    <div className="orc-screen">
      <div className="us-head orc-head">
        <BackToSessions />
        <span className="us-title">ORCHESTRATION</span>
        {teams.length > 1 && [undefined, ...teams].map((t) => (
          <button key={t?.id ?? 'all'} className={`us-tab${only === t ? ' on' : ''}`} aria-pressed={only === t} onClick={() => setTeam(t?.id)}>{t?.lead.name ?? 'All'}</button>
        ))}
        <span className="orc-counts">
          <span><b>{linked}</b> linked</span>
          <span className={n('working') ? 'work' : undefined}><b>{n('working')}</b> working</span>
          <span className={n('waiting') ? 'need' : undefined}><b>{n('waiting')}</b> waiting</span>
          <span><b>{watches}</b> {watches === 1 ? 'watch' : 'watches'}</span>
        </span>
        <span className="us-grow" />
        <SetGoalKey laneId={only?.lead.id} />
        {lanes.length > 1 && from && <button className="df-x" aria-haspopup="menu" title="Pair two open sessions, or have one watch the other" onClick={(e) => pairAt(from, e.currentTarget)}>+ Pair sessions</button>}
        {busy.length > 0 && <button className="df-x bad team-stop" title={`Stop every turn in ${busy.map((t) => `${t.lead.name}'s team`).join(' and ')} and hold watches and messages between them until you write again`} onClick={() => busy.forEach((t) => window.quill.stopTeam(t.id))}>Stop all</button>}
      </div>
      <div className="orc-body">
        <div className="orc-left">
          <div className="orc-scroll">
            {goals.map((g) => <GoalCard key={g.id} g={g} lead={lanes.find((l) => l.id === g.leadId)} />)}
            {!teams.length && (
              <div className="orc-none">
                <Ico n="link" size={16} />
                <p>No sessions work together yet. Pair two below, or ask a session to start workers or watch another.</p>
              </div>
            )}
            {shownTeams.map((t) => (
              <section key={t.id} className="orc-team" aria-label={`${t.lead.name}'s team`}>
                <SessionRow l={t.lead} lead={t.lead} {...row} />
                {t.rows.map((l) => <SessionRow key={l.id} l={l} lead={t.lead} {...row} />)}
              </section>
            ))}
            {!only && loose.length > 0 && (
              <section className="orc-loose" aria-label="Sessions in no team">
                <div className="dn-label">In no team</div>
                {loose.map((l) => <SessionRow key={l.id} l={l} {...row} />)}
              </section>
            )}
          </div>
          <Dispatch lanes={scope} first={from} />
        </div>
        <div className="orc-right">
          <div className="orc-feed" role="log" aria-label="Activity">
            <div className="dn-label">Activity</div>
            {events.length ? events.map((e) => <TeamEventRow key={e.id} e={e} open={open} />) : <p className="orc-quiet">Messages, watch updates, links and note edits show here as they happen.</p>}
          </div>
          {from && (
            <div className="orc-notes">
              {shownTeams.map((t) => (
                <div key={t.id}>
                  {shownTeams.length > 1 && <div className="orc-note-of">{t.lead.name}</div>}
                  <TeamNote laneId={t.id} note={t.lead.teamNote ?? ''} />
                </div>
              ))}
              <Standards key={from} laneId={from} open />
            </div>
          )}
        </div>
      </div>
      {pair && <PairMenu L={L} id={pair.id} at={pair} onClose={() => setPair(undefined)} />}
    </div>
  );
}
