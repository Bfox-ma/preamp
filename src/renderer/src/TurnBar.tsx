// The pinned prompt (docs/systems/chat-transcript.md, The pinned prompt): one line docked above the transcript with the
// prompt you read under, its live step and time; resting on it shows the whole prompt; the turn index lists every prompt
// to jump to. Those two hang in .transcript-wrap over the scroller, so opening one never moves the conversation.
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Entry } from '../../core/session';
import { fmtDuration } from '../../core/tools';
import { agentLine, parseAgentMessage } from '../../core/orchestration';
import { oneLine, turnInfo, userTurnsOf, type UserTurn } from '../../core/turns';
import { TickPause, useTick } from './instant';
import { CopyButton, toolName } from './ui';

/** Blocks in the step meter at most; the count beside it goes on. */
const SEGS = 12;
const OPEN_MS = 180;
const CLOSE_MS = 120;
const hm = (d?: Date) => (d ? new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '');

/** Calls back when you scroll, not when the view only follows new text down. */
export function useUserScroll(el: HTMLElement | null, on: boolean, fn: () => void, follow?: () => void) {
  const cb = useRef({ fn, follow });
  cb.current = { fn, follow };
  useEffect(() => {
    if (!on || !el) return;
    let last = el.scrollTop;
    const go = () => {
      const up = el.scrollTop < last - 1;
      last = el.scrollTop;
      if (up || el.scrollHeight - el.scrollTop - el.clientHeight > 40) cb.current.fn();
      else cb.current.follow?.();
    };
    el.addEventListener('scroll', go);
    return () => el.removeEventListener('scroll', go);
  }, [el, on]);
}

/** Esc closes this first, wherever the keyboard is, and goes no further (it would interrupt the turn). */
function useEscape(on: boolean, close: () => void) {
  const cb = useRef(close);
  cb.current = close;
  const paused = useContext(TickPause);
  useEffect(() => {
    if (!on || paused) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cb.current();
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [on, paused]);
}

export const StickyPrompt = React.memo(function StickyPrompt({ text, now, last, eid, entries, busy, startedAt, scroll, onJump, onLeave }: {
  text: string;
  /** The Now header setting: the turn's step, time and tool count too. */
  now: boolean;
  last: boolean;
  eid?: string;
  entries: Entry[];
  busy: boolean;
  startedAt?: number;
  scroll: HTMLElement | null;
  onJump: (eid: string) => void;
  /** The index closed: the keyboard goes back to the prompt. */
  onLeave: () => void;
}) {
  const turns = useMemo(() => userTurnsOf(entries), [entries]);
  const info = useMemo(() => (now ? turnInfo(entries, last ? undefined : eid) : undefined), [now, last, eid, entries]);
  const paused = useContext(TickPause);
  const live = now && last && busy && !paused;
  useTick(live);
  const [card, setCard] = useState(false);
  const [index, setIndex] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const after = (ms: number, open: boolean) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCard(open), ms);
  };
  const shut = () => (clearTimeout(timer.current), setCard(false));
  useEffect(() => () => clearTimeout(timer.current), []);
  // Another prompt under the bar: the card was about the one before.
  useEffect(shut, [eid]);
  useUserScroll(scroll, card, shut);
  useEscape(card, shut);

  const at = turns.findIndex((t) => t.eid === eid);
  const turn: UserTurn | undefined = turns[at];
  const full = useMemo(() => {
    const e = eid ? entries.find((x) => x?.kind === 'user' && String(x.id) === eid) : undefined;
    return e?.kind === 'user' ? e.text : text;
  }, [eid, entries, text]);
  const agent = useMemo(() => parseAgentMessage(full), [full]);
  const line = agent && agentLine(agent);
  const shown = oneLine(line?.text ?? text);
  const step = live ? info?.step : undefined;
  const n = info?.calls ?? 0;
  const tools = n ? `${n} ${n === 1 ? 'tool' : 'tools'}` : '';
  const time = live ? (startedAt ? fmtDuration(Math.max(0, Date.now() - startedAt)) : '') : (info?.took ?? '');
  const rest = live ? '' : [time, tools].filter(Boolean).join(' \u00b7 ');
  const kind = step ? (step.label ?? toolName(step.name)) : '';
  const arg = step ? (step.arg ?? step.summary) : '';
  const hover = {
    onPointerEnter: () => (card ? clearTimeout(timer.current) : !index && after(OPEN_MS, true)),
    onPointerLeave: () => after(CLOSE_MS, false),
  };
  const jump = () => (shut(), setIndex(false), eid && onJump(eid));
  return (
    <>
      <div className="sticky-prompt cli-now p1 st-pin" role="button" tabIndex={-1} aria-label={`${line?.tag ?? 'Prompt'}: ${shown}. Jump to it`} onClick={jump} {...hover}>
        <span className={`hf-lamp ${live ? 'working' : info?.took ? 'done' : 'idle'}`} aria-hidden="true" />
        <span className={`st-pin-you${line ? ' agent' : ''}`} aria-hidden="true">{line?.tag ?? 'You'}</span>
        <span className="st-pin-prompt">{shown}</span>
        {(live || rest) && (
          <span className="st-pin-r">
            {live ? (
              <>
                <span className="st-pin-kind">{step ? kind : 'Thinking'}</span>
                {arg && <span className="st-pin-arg">{oneLine(arg)}</span>}
                {time && <span className="st-pin-time">{time}</span>}
                {n > 0 && (
                  <span className="st-pin-steps" title={tools}>
                    <span className="st-pin-seg" aria-hidden="true">
                      {Array.from({ length: Math.min(n, SEGS) }, (_, i) => (
                        <i key={i} className={step?.status === 'running' && i === Math.min(n, SEGS) - 1 ? 'r' : undefined} />
                      ))}
                    </span>
                    <span className="st-pin-n">{n} {n === 1 ? 'tool' : 'tools'}</span>
                  </span>
                )}
              </>
            ) : (
              <span className="st-pin-time">{rest}</span>
            )}
          </span>
        )}
        {turns.length > 1 && (
          <button
            className={`st-pin-index${index ? ' on' : ''}`}
            aria-haspopup="menu"
            aria-expanded={index}
            aria-label={`Prompt ${at + 1} of ${turns.length}. All prompts`}
            title="All prompts (Alt+Up / Down steps through them)"
            onPointerEnter={() => clearTimeout(timer.current)}
            // Its own press closes the open list; the list's outside-press rule would only reopen it.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              shut();
              setIndex((x) => !x);
            }}
          >
            {at + 1}/{turns.length}
          </button>
        )}
      </div>
      {card && (
        <div className="st-pin-hover" role="note" aria-label="The whole prompt" {...hover}>
          <div className="st-pin-hh">
            <span className="hf-label">Prompt #{turn?.n ?? ''}</span>
            {turn?.at && <span className="st-pin-ht">{hm(turn.at)}</span>}
            <span className="grow" />
            <CopyButton text={() => full} title="Copy this prompt" />
          </div>
          <div className="st-pin-hb">{agent && agent.kind !== 'watch' ? line!.text : full}</div>
          {(live || rest) && (
            <div className="st-pin-hf">
              {live ? (
                <span className="st-pin-hs">
                  <b>{step ? kind : 'Thinking'}</b> {arg}
                </span>
              ) : (
                <span>{time ? `Done in ${rest}` : tools}</span>
              )}
              <span className="grow" />
              <span className="st-pin-hj">Click bar to jump</span>
            </div>
          )}
        </div>
      )}
      {index && (
        <TurnIndex
          turns={turns}
          at={at}
          onPick={(id) => (setIndex(false), onJump(id), onLeave())}
          onClose={(back) => (setIndex(false), back && onLeave())}
        />
      )}
    </>
  );
});

/** Every prompt of the conversation: its number, its words, the files changed under it or an error lamp. */
function TurnIndex({ turns, at, onPick, onClose }: { turns: UserTurn[]; at: number; onPick: (eid: string) => void; onClose: (back: boolean) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEscape(true, () => onClose(true));
  useEffect(() => {
    const row = box.current?.querySelector<HTMLElement>('.on') ?? box.current?.querySelector<HTMLElement>('.st-turn');
    row?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
    const out = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close.current(false);
    window.addEventListener('pointerdown', out);
    return () => window.removeEventListener('pointerdown', out);
  }, []);
  return (
    <div
      ref={box}
      className="st-turn-pop"
      role="menu"
      aria-label="Prompts in this conversation"
      onKeyDown={(e) => {
        const rows = [...(box.current?.querySelectorAll<HTMLElement>('.st-turn') ?? [])];
        const i = rows.indexOf(document.activeElement as HTMLElement);
        const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1 }[e.key];
        if (to === undefined || e.altKey || e.ctrlKey) return;
        e.preventDefault();
        e.stopPropagation();
        rows[Math.max(0, Math.min(rows.length - 1, to))]?.focus();
      }}
    >
      {turns.map((t, i) => (
        <button key={t.eid} role="menuitem" className={`st-turn${i === at ? ' on' : ''}`} aria-current={i === at || undefined} onClick={() => onPick(t.eid)}>
          <span className="st-turn-n">{t.n}</span>
          <span className="st-turn-t">{t.from && <span className="st-turn-from">{t.from}</span>}{t.text}</span>
          {t.error ? (
            <span className="hf-lamp error" role="img" aria-label="An error in this turn" title="An error in this turn" />
          ) : t.files > 0 ? (
            <span className="st-turn-f">{t.files} {t.files === 1 ? 'file' : 'files'}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
