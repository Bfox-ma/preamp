// Suggestions (design S1, 2026-12-09; docs/systems/sessions-and-panes.md): one card at the top of Details, only for
// anomalies (2026-12-21): the project pushes as the wrong GitHub account, a server this session runs crashed, this
// account is near its 5-hour limit while another has room, or a card the session pinned itself (pin_card). What needs
// you (asks, questions, finished sessions) is the title bar's and Ctrl+J's job, not this card's. Dots page through
// several; x hides one until it changes.
import { ghMismatch } from './GitHub';
import { NEAR_LIMIT, repoOf } from './common';
import React, { useState } from 'react';
import type { LaneSummary, LanesWire, WireState } from '../../main/index';
import { useTick } from './instant';
import { OPEN_SERVERS } from './Servers';
import { Dots, useChatLanes } from './Renderers';

type Card = { key: string; kind: string; lamp: string; body: React.ReactNode; acts: { label: string; run: () => void }[] };

function Countdown({ to }: { to: number }) {
  useTick(true, 1000);
  const s = Math.max(0, Math.round((to - Date.now()) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return <b className="sg-big">{h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`}</b>;
}

/** The anomalies, most urgent first: wrong GitHub account, a near limit with a switch, a crashed server, a pinned card. */
function cardsFor(s: WireState, L: LanesWire, all: LaneSummary[]): Card[] {
  const me = L.lanes.find((l) => l.id === s.laneId) ?? all.find((l) => l.id === s.laneId);
  const out: Card[] = [];
  // This account's 5 hours running out, with the account that has room.
  const lim = L.limitsByAccount[s.accountId]?.five_hour;
  const other = L.accounts.find((a) => a.id !== s.accountId && (L.limitsByAccount[a.id]?.five_hour?.pct ?? 0) < NEAR_LIMIT);
  if (lim && lim.pct >= 85 && lim.resetsAt && other) {
    const name = L.accounts.find((a) => a.id === s.accountId)?.label ?? 'This account';
    out.push({
      key: `limit:${s.accountId}:${lim.resetsAt}`,
      kind: 'Limit',
      lamp: 'var(--warn)',
      body: (
        <>
          <div className="sg-k">
            {name.toUpperCase()} 5H · {Math.round(lim.pct)}%
          </div>
          <Countdown to={lim.resetsAt * 1000} />
          <div className="sg-s">until it resets · {other.label} has room</div>
          <Dots pct={lim.pct} n={20} color={lim.pct >= 95 ? 'var(--need)' : 'var(--warn)'} />
        </>
      ),
      acts: [{ label: `SWITCH TO ${other.label.toUpperCase()}`, run: () => window.quill.setLaneAccount(s.laneId, other.id) }],
    });
  }
  // A server this session runs went down.
  for (const c of me?.crashed ?? [])
    out.push({
      key: `crash:${c.server}`,
      kind: 'Server',
      lamp: 'var(--need)',
      body: (
        <>
          <div className="sg-k">:{c.port} STOPPED</div>
          <div className="sg-t">{c.name} exited{c.code !== undefined && c.code !== null ? ` (code ${c.code})` : ''}</div>
        </>
      ),
      acts: [{ label: 'SERVERS', run: () => window.dispatchEvent(new Event(OPEN_SERVERS)) }],
    });
  // This project's repo belongs to the other GitHub account (its origin owner): a push would go out as the wrong one.
  const ghRoot = me ? repoOf(me) : undefined;
  const mm = ghMismatch(L.github, ghRoot);
  if (mm && ghRoot)
    out.push({
      key: `gh:${ghRoot}:${mm.using.login}`,
      kind: 'GitHub',
      lamp: 'var(--need)',
      body: (
        <>
          <div className="sg-k">WRONG GITHUB ACCOUNT?</div>
          <div className="sg-t">
            This is a {mm.owner} repo, but the project pushes as {mm.using.login} ({mm.using.kind})
          </div>
          <div className="sg-s">origin is under {mm.owner}; {mm.better.login} belongs to it</div>
        </>
      ),
      acts: [{ label: `USE ${mm.better.login.toUpperCase()} HERE`, run: () => window.quill.setGithubAccount(ghRoot, mm.better.login) }],
    });
  // A card this session pinned itself.
  if (me?.pin) {
    const p = me.pin;
    out.push({
      key: `pin:${s.laneId}:${p.at}`,
      kind: 'Pinned',
      lamp: 'var(--work)',
      body: (
        <>
          <div className="sg-k">{p.title.toUpperCase()}</div>
          {p.until ? <Countdown to={p.until} /> : null}
          {p.percent !== undefined ? (
            <>
              <b className="sg-big">{Math.round(p.percent)}%</b>
              <Dots pct={p.percent} n={20} />
            </>
          ) : null}
          {p.detail && <div className="sg-s">{p.detail}</div>}
        </>
      ),
      acts: [],
    });
  }
  return out;
}

/** Hidden cards, by key, for this window's life (a card whose state changes gets a new key and comes back). */
const hidden = new Set<string>();

export function Suggest({ s, L }: { s: WireState; L: LanesWire }) {
  const [, bump] = useState(0);
  const [at, setAt] = useState(0);
  const all = useChatLanes();
  const cards = cardsFor(s, L, all).filter((c) => !hidden.has(c.key));
  if (!cards.length) return null;
  const i = Math.min(at, cards.length - 1);
  const c = cards[i];
  return (
    <section className="sg-card" aria-label="Suggested">
      <div className="sg-gut" aria-hidden="true">
        <span className="sg-lamp" style={{ background: c.lamp, boxShadow: `0 0 6px ${c.lamp}` }} />
        <span className="sg-vt">{c.kind}</span>
      </div>
      <div className="sg-body">
        <button className="sg-x" title="Hide this until it changes" onClick={() => (hidden.add(c.key), bump((n) => n + 1))}>
          {'×'}
        </button>
        {c.body}
        {c.acts.length > 0 && (
          <div className="sg-acts">
            {c.acts.map((a, k) => (
              <button key={a.label} className={`rr-btn${k === 0 ? ' acc' : ''}`} onClick={a.run}>
                {a.label}
              </button>
            ))}
          </div>
        )}
        {cards.length > 1 && (
          <div className="sg-pages">
            {cards.map((x, k) => (
              <button key={x.key} className={k === i ? 'on' : ''} aria-label={x.kind} title={x.kind} onClick={() => setAt(k)} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
