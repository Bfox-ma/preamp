// What a window without the keyboard shows (ADR 0047): in focus mode a summary card over its session, in the ordinary
// grid only a corner mark for what waits unsent there.
import React, { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { LaneSummary, WireState } from '../../main/index';
import { ASK_BODY_MAX, diffLine, planLine, resultText, showsAll } from '../../core/now';
import { agentLabel, engineLabel, relPath } from '../../core/tools';
import { useTick } from './Agents';
import { ago, clock, elapsed, nowWords } from './common';
import type { Draft } from './Composer';
import { askWords, files, RunTime, useNow } from './DetailsNow';
import { Ico } from './icons';
import { arrive, useAnswerGuard, useSteady } from './instant';
import { CardMeters } from './Meters';
import { askAnswers, bgLive, DiffLines } from './SessionRail';

type Kind = 'working' | 'needs' | 'done' | 'idle' | 'error';
const WORD: Record<Kind, string> = { working: 'Working', needs: 'Needs you', done: 'Finished', idle: 'Idle', error: 'Error' };
/** Agents a card lists by name. */
const AGENTS = 2;
/** Its own clock, so the card does not re-render each second. */
function Since({ kind, me }: { kind: Kind; me: LaneSummary }) {
  useTick(kind !== 'idle', kind === 'working' || kind === 'needs' ? 1000 : 30_000);
  const text = kind === 'working' ? me.status === 'working' && me.startedAt && clock(me.startedAt)
    : kind === 'needs' ? me.waitingSince && elapsed(me.waitingSince)
    : kind !== 'idle' && me.finishedAt && ago(me.finishedAt);
  return text ? <span>{text}</span> : null;
}

/** The keyboard stays in the large window's prompt. */
const keep = (e: React.MouseEvent) => e.preventDefault();

/** A path breaks after its slashes before it breaks inside a name. */
const Breaks = ({ text }: { text: string }) => <>{text.split(/(?<=[\\/])/).map((x, i) => <React.Fragment key={i}>{i > 0 && <wbr />}{x}</React.Fragment>)}</>;

function Needs({ s, me, onReview }: { s: WireState; me: LaneSummary; onReview: () => void }) {
  const { ask, allow } = askAnswers(me);
  const guard = useAnswerGuard(`${me.id}:${me.waitingId}`);
  const p = s.pending;
  const input = p?.input ?? {};
  const said = typeof input.description === 'string' ? input.description : '';
  const asked = (input.questions as { question?: unknown }[] | undefined)?.[0]?.question;
  const title = ask ? (/^Do you want to proceed/.test(ask.question) && said ? said : ask.question) : typeof asked === 'string' ? asked : p ? askWords(p) : `${engineLabel(me.engine ?? 'claude')} is waiting for you`;
  // The two arrive apart: what is drawn (ask) must be of the request that is judged (pending).
  const whole = !!ask && !!p && p.id === me.waitingId && showsAll(p.tool, input, ask);
  const cut = (ask?.body?.length ?? 0) >= ASK_BODY_MAX;
  const file = input.file_path ?? input.notebook_path;
  const path = typeof file === 'string' && p && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(p.tool) ? relPath(file, s.root) : '';
  const line = ask?.body || (path ? '' : ask?.arg);
  return (
    <>
      <p className="pcd-main">{title}</p>
      {path && <p className="pcd-dim pcd-path"><Breaks text={path} /></p>}
      {ask && (ask.hunks?.length ? <div className="pcd-code"><DiffLines ask={ask} /></div> : line && <code className="pcd-code"><Breaks text={line} />{cut && '\u2026'}</code>)}
      {ask && !whole && <p className="pcd-dim">Review to see all of it</p>}
      {me.waitingMore > 0 && <p className="pcd-dim">{me.waitingMore} more after this one</p>}
      <div className="pcd-acts" onKeyDown={(e) => (e.repeat || e.nativeEvent.isComposing) && (e.key === 'Enter' || e.key === ' ') && e.preventDefault()}>
        {whole && !me.following && (
          <button className="pcd-btn pri" onMouseDown={keep} onClick={(e) => guard.may(e) && allow()}>Allow once</button>
        )}
        <button className="pcd-btn" onMouseDown={keep} onClick={onReview}>Review</button>
      </div>
    </>
  );
}

/** The window's session at a glance. `s` is the tab in view; its pane stays mounted, hidden, behind this. */
export const PaneCard = React.memo(function PaneCard({ s, me, onReview }: { s: WireState; me: LaneSummary; onReview: () => void }) {
  const { plan, agents, agentCount, changes } = useNow(s, me).now;
  const bg = bgLive(me);
  const kind: Kind = me.status === 'waiting' ? 'needs' : me.status === 'working' || bg ? 'working' : me.status;
  const step = useSteady(me.status === 'working' ? nowWords(me) : '');
  const wrapping = !!me.wrapup && me.wrapup.row === undefined;
  const doing = wrapping ? me.wrapup!.line
    : me.compacting ? 'Compacting the conversation'
    : plan?.current ?? (bg ? (me.agents ? `Waiting on ${me.agents} ${me.agents === 1 ? 'agent' : 'agents'}` : me.workflow ? `Workflow: ${me.workflow.phase}` : `Waiting on ${me.shells} background ${me.shells === 1 ? 'command' : 'commands'}`)
    : step || me.peek.prompt || 'Starting');
  const said = kind === 'done' || kind === 'idle' ? resultText(s.entries) || me.gist : undefined;
  const diff = diffLine(changes);
  return (
    <div className={`pcd ${kind}`} role="group" aria-label={`${me.name}: ${WORD[kind]}`}>
      <div key={kind === 'needs' ? `ask:${me.waitingId}` : kind} className="pcd-body">
        {(kind !== 'idle' || said) && (
          <p className="pcd-state">
            <b>{wrapping && kind === 'working' ? 'Wrapping up' : WORD[kind]}</b>
            {kind === 'working' && plan && <span>{planLine(plan)}</span>}
            {me.limited && <span>at the usage limit, continues by itself</span>}
            <Since kind={kind} me={me} />
            {me.wrapup && !wrapping && <span>Compact queued</span>}
          </p>
        )}
        {kind === 'needs' ? (
          <Needs s={s} me={me} onReview={onReview} />
        ) : kind === 'working' ? (
          <>
            <p className="pcd-main" title={doing}>{doing}</p>
            {plan && (
              <div className={`now-bar${plan.total > 24 ? ' many' : ''}`} aria-hidden="true">
                {plan.items.map((t) => <i key={t.id} className={t.state} />)}
              </div>
            )}
            {agents.length > 0 && (
              <ul className="pcd-agents">
                {agents.slice(0, AGENTS).map((a) => (
                  <li key={a.id}>
                    <i className="now-dot working" aria-hidden="true" />
                    <span className="now-t">{a.task || agentLabel(a.name)}</span>
                    <span className="now-n"><RunTime from={Date.now() - a.ms} /></span>
                    {a.step && <span className="now-d">{a.step}</span>}
                  </li>
                ))}
                {agentCount > AGENTS && <li className="pcd-dim">{agentCount - AGENTS} more running</li>}
              </ul>
            )}
          </>
        ) : kind === 'error' ? (
          <>
            <p className="pcd-main">{me.error || 'It stopped with an error.'}</p>
            <div className="pcd-acts"><button className="pcd-btn" onMouseDown={keep} onClick={onReview}>Review</button></div>
          </>
        ) : (
          <p className={said ? 'pcd-said' : 'pcd-main'}>{said || 'Ready'}</p>
        )}
      </div>
      <div className="pcd-foot">
        <CardMeters id={me.id} />
        {changes && (
          <span className="pcd-diff">
            {diff && <><span className="df-add">+{changes.added}</span> <span className="df-del">{'\u2212'}{changes.removed}</span> {'\u00b7'} </>}
            {files(changes.files)}
          </span>
        )}
      </div>
    </div>
  );
});

/** The one thing at the foot of a window without the keyboard: an unsent draft, or how many prompts are queued. */
export function WaitingMark({ draft, queued, left, onGo }: { draft: Draft; queued: number; /** The keyboard has just gone from this window: it fades in. */ left: boolean; onGo: () => void }) {
  const text = useSyncExternalStore(draft.sub, draft.get).trim();
  const box = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (left && box.current) arrive(box.current);
  }, []);
  if (!text && !queued) return null;
  const first = text.replace(/\s+/g, ' ').slice(0, 60);
  const tip = [first && `Draft: ${first}${text.length > 60 ? '\u2026' : ''}`, queued > 0 && `${queued} queued`].filter(Boolean).join('\n');
  // Tab onto it does not focus the window (focusMe in Pane): that would take the mark away and leave Enter to send the draft.
  return (
    <button ref={box} className="qw-mark" title={tip} aria-label={`${tip.replace('\n', ', ')}. Go to this session`} onClick={onGo}>
      <Ico n="rename" size={16} />
      {queued > 0 && <span className="qw-n">{queued}</span>}
    </button>
  );
}
