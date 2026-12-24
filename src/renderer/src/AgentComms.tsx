/*
 * A prompt another session typed, or the app for one (docs/systems/orchestration.md): a message, an update from a watched
 * session, a worker's brief or a notice to the team, as a card of its own instead of your prompt. The words are read back
 * by parseAgentMessage (src/core/orchestration.ts), so a resumed conversation shows them the same way.
 */
import React, { useState } from 'react';
import { agentLine, type AgentMessage } from '../../core/orchestration';
import { focusSession } from './instant';
import { Rich } from './Rich';
import { engineName, Lamp, openBeside, useOpenLanes } from './Team';
import { CopyButton } from './ui';

const hm = (d: Date) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const KIND: Record<AgentMessage['kind'], string> = { message: 'Agent msg', team: 'Team', brief: 'Worker brief', watch: 'Watch', goal: 'Goal' };
/** The watch's state in the tag, and the card's signal colour. */
const EVENT = { done: ['Done', 'ok'], waiting: ['Waiting', 'warn'], error: ['Error', 'err'], update: ['Update', ''] } as const;
/** Longer than this starts folded. */
const FOLD_LINES = 4;

/** Who sent it: opens that session while one of that name is open (Alt click: beside this one). */
function Sender({ name, engine }: { name: string; engine?: string }) {
  const l = useOpenLanes().find((x) => x.name === name);
  if (!l) return <span className="acm-from"><span>{name}</span>{engine && <span className="team-eng">{engine}</span>}</span>;
  return (
    <button className="acm-from" title={`Open ${name} (Alt click: beside this session)`} onClick={(e) => (e.altKey ? openBeside(l.id) : focusSession(l.id))}>
      <Lamp l={l} />
      <span>{name}</span>
      <span className="team-eng">{engineName(l)}</span>
    </button>
  );
}

function Fold({ label, open: start, children }: { label: string; open: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <div className="acm-fold">
      <button className="acm-fold-h" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? '\u2013' : '+'}</span> {label}
      </button>
      {open && <div className="acm-fold-b">{children}</div>}
    </div>
  );
}
const short = (t: string) => t.split('\n').length <= FOLD_LINES && t.length <= 400;

function WatchBody({ m }: { m: Extract<AgentMessage, { kind: 'watch' }> }) {
  return (
    <>
      <div className="acm-headline">{m.headline}</div>
      {m.asks && <div className="acm-flag warn"><b>Asks:</b> {m.asks}</div>}
      {m.errors && <div className="acm-flag err"><b>Error:</b> {m.errors}</div>}
      {(m.branch || m.commit || m.files) && (
        <div className="acm-chips">
          {m.branch && <span title="Branch">{m.branch}</span>}
          {m.commit && <span title="Latest commit">{m.commit}</span>}
          {m.files && <span title={m.files.join('\n')}>{m.files.length} {m.files.length === 1 ? 'file' : 'files'} edited</span>}
        </div>
      )}
      {m.last && <Fold label="Last reply" open={short(m.last)}><Rich text={m.last} /></Fold>}
      {m.stat && <Fold label="Uncommitted" open={short(m.stat)}><pre>{m.stat}</pre></Fold>}
      {m.note && <div className="acm-note"><b>Your note:</b> {m.note}</div>}
    </>
  );
}

export const AgentCommsCard = React.memo(function AgentCommsCard({ m, text, eid, at, acts }: { m: AgentMessage; text: string; eid?: number; at?: Date; acts?: React.ReactNode }) {
  const ev = m.kind === 'watch' ? EVENT[m.event] : undefined;
  const pin = agentLine(m).text;
  return (
    // .you: a turn starts here, for the pinned prompt and Alt+Up / Down; data-pin is what the pin says.
    <section className={`you acm ${m.kind}${ev?.[1] ? ` ${ev[1]}` : ''}`} data-eid={eid} data-pin={pin.slice(0, 300)} aria-label={`${KIND[m.kind]}${'from' in m ? ` from ${m.from}` : ''}`}>
      <header className="acm-head">
        <span className="acm-tag"><i aria-hidden="true" />{KIND[m.kind]}{ev && ` \u00b7 ${ev[0]}`}</span>
        {'from' in m && <span className="acm-by">From</span>}
        {'from' in m && <Sender name={m.from} engine={'engine' in m ? m.engine : undefined} />}
        <span className="acm-grow" />
        <span className="acm-end">
          <span className="acm-acts">
            {acts}
            <CopyButton text={() => (m.kind === 'message' || m.kind === 'team' || m.kind === 'goal' ? m.body : m.kind === 'brief' ? m.task : text)} title="Copy this message" />
          </span>
          {at && <span className="acm-at">{hm(at)}</span>}
        </span>
      </header>
      <div className="acm-body">
        {m.kind === 'watch' ? (
          <WatchBody m={m} />
        ) : m.kind === 'brief' ? (
          <>
            {(m.role || m.branch) && (
              <div className="acm-chips">
                {m.role && <span title="Its role in the team">{m.role}</span>}
                {m.branch && <span title="Its own branch">{m.branch}</span>}
              </div>
            )}
            <Rich text={m.task} />
            <Fold label="Worker brief: rules" open={false}><pre>{m.rules}</pre></Fold>
          </>
        ) : (
          <Rich text={m.body} />
        )}
      </div>
    </section>
  );
});
