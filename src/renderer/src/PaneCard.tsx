// What a window without the keyboard shows (ADR 0047): in focus mode a summary card over its session, in the ordinary
// grid only a corner mark for what waits unsent there.
import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { LaneSummary, WireState } from '../../main/index';
import { diffLine, planLine, resultText } from '../../core/now';
import { agentLabel, engineLabel } from '../../core/tools';
import { useTick } from './Agents';
import { ago, clock, elapsed, meterTone, stepWords } from './common';
import type { Draft } from './Composer';
import { askWords, files, RunTime, useNow } from './DetailsNow';
import { Ico } from './icons';
import { useSteady } from './instant';
import { askAnswers, bgLive } from './SessionRail';

type Kind = 'working' | 'needs' | 'done' | 'idle' | 'error';
const WORD: Record<Kind, string> = { working: 'Working', needs: 'Needs you', done: 'Finished', idle: 'Idle', error: 'Error' };
/** Agents a card lists by name. */
const AGENTS = 2;
/** Where askOf() in main cuts a command: past it, only the box in the window has all of it. */
const BODY_MAX = 600;
/** As a permission box (useCardKeys): an ask is answerable only once it has been on screen for a moment. */
const ARM_MS = 450;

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

function Needs({ s, me, onReview }: { s: WireState; me: LaneSummary; onReview: () => void }) {
  const { ask, allow } = askAnswers(me);
  const armedFor = useRef<number>(undefined);
  useEffect(() => {
    const t = setTimeout(() => (armedFor.current = me.waitingId), ARM_MS);
    return () => clearTimeout(t);
  }, [me.waitingId]);
  const input = s.pending?.input ?? {};
  const said = typeof input.description === 'string' ? input.description : '';
  const asked = (input.questions as { question?: unknown }[] | undefined)?.[0]?.question;
  const title = ask ? (/^Do you want to proceed/.test(ask.question) && said ? said : ask.question) : typeof asked === 'string' ? asked : s.pending ? askWords(s.pending) : me.waitingTool === 'ExitPlanMode' ? 'Review the plan' : `${engineLabel(me.engine ?? 'claude')} is waiting for you`;
  const code = ask && (s.pending?.tool === 'Write' ? ask.arg : ask.body || ask.arg);
  return (
    <>
      <p className="pcd-main">{title}</p>
      {code && <code className="pcd-code">{code}</code>}
      {me.waitingMore > 0 && <p className="pcd-dim">{me.waitingMore} more after this one</p>}
      <div className="pcd-acts">
        {ask && !me.following && s.pending?.id === me.waitingId && (ask.body?.length ?? 0) < BODY_MAX && (
          // detail: the second click of a double-click could answer the ask that took this one's place.
          <button className="pcd-btn pri" onMouseDown={keep} onClick={(e) => e.detail < 2 && armedFor.current === me.waitingId && allow()}>Allow once</button>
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
  const step = useSteady(me.status === 'working' ? stepWords(me.now ?? '') : '');
  const doing = me.compacting ? 'Compacting the conversation'
    : plan?.current ?? (bg ? (me.agents ? `Waiting on ${me.agents} ${me.agents === 1 ? 'agent' : 'agents'}` : me.workflow ? `Workflow: ${me.workflow.phase}` : `Waiting on ${me.shells} background ${me.shells === 1 ? 'command' : 'commands'}`)
    : step || me.peek.prompt || 'Starting');
  const said = kind === 'done' || kind === 'idle' ? resultText(s.entries) || me.gist : undefined;
  const diff = diffLine(changes);
  return (
    <div className={`pcd ${kind}`} role="group" aria-label={`${me.name}: ${WORD[kind]}`}>
      <div key={kind === 'needs' ? `ask:${me.waitingId}` : kind} className="pcd-body">
        <p className="pcd-state">
          <b>{WORD[kind]}</b>
          {kind === 'working' && plan && <span>{planLine(plan)}</span>}
          {me.limited && <span>at the usage limit, continues by itself</span>}
          <Since kind={kind} me={me} />
        </p>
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
        {me.ctxPct > 0 && (
          <span className={`pcd-ctx${meterTone(me.ctxPct, 'context')}`} title={`Context ${me.ctxPct}% used`}>
            <i className="pcd-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, me.ctxPct)}%` }} /></i>
            {me.ctxPct}%
          </span>
        )}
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
export function WaitingMark({ draft, queued }: { draft: Draft; queued: number }) {
  const text = useSyncExternalStore(draft.sub, draft.get).trim();
  if (!text && !queued) return null;
  const first = text.replace(/\s+/g, ' ').slice(0, 60);
  const tip = [first && `Draft: ${first}${text.length > 60 ? '\u2026' : ''}`, queued > 0 && `${queued} queued`].filter(Boolean).join('\n');
  // The press itself focuses the window, as anywhere in it.
  return (
    <button className="qw-mark" title={tip} aria-label={`${tip.replace('\n', ', ')}. Go to this session`}>
      <Ico n="rename" size={16} />
      {queued > 0 && <span className="qw-n">{queued}</span>}
    </button>
  );
}
