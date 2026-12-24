// The Changes tab's record column (design G1, 2026-12-09; docs/systems/files-and-editor.md): this session's display
// (commits, decisions, changes of direction, milestones), Now (what is not committed: the latest result line and the
// changed files, Commit), then the timeline newest first under each milestone's rule. Decisions carry your words and
// what was turned down; changes of direction are amber. Data: record.ts in main, refreshed on its 'record' push.
import React, { useEffect, useState } from 'react';
import type { LaneStatus, RecordItem, RecordWire } from '../../main/index';
import { StripWave } from './SessionList';
import { OPINION_EVENT } from './common';

const hm = (t: number) => {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toTimeString().slice(0, 5) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

function useRecord(laneId: string, sessionId: string | undefined) {
  const [rec, setRec] = useState<RecordWire | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => void window.quill.sessionRecord(laneId).then((r) => live && setRec(r));
    load();
    const off = window.quill.onRecord((sid) => sid === sessionId && load());
    return () => {
      live = false;
      off();
    };
  }, [laneId, sessionId]);
  return rec;
}

function Item({ it }: { it: RecordItem }) {
  const kind = it.kind === 'decision' ? 'dec' : it.kind === 'turn' ? 'turn' : 'cm';
  return (
    <div className={`rc-it ${kind}`}>
      <span className="rc-tm">{hm(it.at)}</span>
      <span className="rc-ic" aria-hidden="true">
        <i />
      </span>
      <div className="rc-tx">
        <div className="rc-s">
          {it.kind === 'turn' && <b>Changed direction: </b>}
          {it.kind === 'decision' ? <b>{it.text}</b> : it.text}
        </div>
        {it.kind === 'commit' ? (
          <div className="rc-sub mono">
            {it.hash}
            {it.files ? ` · ${it.files} ${it.files === 1 ? 'file' : 'files'}` : ''}
          </div>
        ) : (
          !!it.dropped?.length && (
            <div className="rc-sub">
              {it.kind === 'turn' ? 'Dropped: ' : 'Turned down: '}
              {it.dropped.map((d, i) => (
                <React.Fragment key={i}>
                  {i > 0 && ', '}
                  <span className="rc-rj">{d}</span>
                </React.Fragment>
              ))}
            </div>
          )
        )}
        {it.said && <div className="rc-q">{it.said}</div>}
      </div>
    </div>
  );
}

export function RecordColumn({ laneId, sessionId, status, files, changed, onCommit }: {
  laneId: string;
  sessionId?: string;
  status: LaneStatus;
  /** The changed-files list (Now's body). */
  files: React.ReactNode;
  changed: number;
  onCommit: () => void;
}) {
  const rec = useRecord(laneId, sessionId);
  const items = rec?.items ?? [];
  const marks = rec?.milestones ?? [];
  const n = (k: RecordItem['kind']) => items.filter((i) => i.kind === k).length;
  const lastCommit = items.filter((i) => i.kind === 'commit').at(-1)?.at ?? 0;
  const nowText = rec?.result && (rec.resultAt ?? 0) > lastCommit ? rec.result : '';
  const working = status === 'working';
  // Newest milestone first; inside each, newest item first. Items whose milestone is unknown go under the newest.
  const names = marks.map((m) => m.name);
  const groups = [...names].reverse().map((name) => ({ name, items: items.filter((i) => i.milestone === name || (!names.includes(i.milestone) && name === names.at(-1))).reverse() }));
  const [reading, setReading] = useState('');
  const read = () => {
    setReading('');
    void window.quill.readRecord(laneId).then((r) => !r.ok && setReading(r.error ?? 'Could not read it.'));
  };
  return (
    <div className="rc-col">
      <div className="rc-disp" aria-label="This session's record">
        <span><i>COMMITS</i><b>{n('commit')}</b></span>
        <span><i>DECIDED</i><b className="w">{n('decision')}</b></span>
        <span><i>TURNS</i><b className="a">{n('turn')}</b></span>
        <span className="rc-ms"><i>MILESTONES</i><b>{marks.length}</b></span>
      </div>
      <div className={`rc-now${changed ? '' : ' clean'}`}>
        <div className="rc-now-h">
          <span>{changed ? 'NOW · NOT COMMITTED' : 'NOW · ALL COMMITTED'}</span>
          {working && <StripWave kind="working" />}
          <span className="grow" />
          {changed > 0 && <span className="rc-k">{changed} {changed === 1 ? 'FILE' : 'FILES'}</span>}
          {changed > 0 && (
            <button
              className="rc-k"
              onClick={() => window.dispatchEvent(new CustomEvent(OPINION_EVENT, { detail: { laneId, changes: '', loop: true } }))}
              disabled={working}
              title={working ? 'Wait for the turn to finish' : 'Critique & revise: another agent reviews the uncommitted changes, the agent fixes what holds up, and it looks again (up to 2 rounds)'}
            >
              CRITIQUE
            </button>
          )}
          {changed > 0 && (
            <button className="rc-k acc" onClick={onCommit} disabled={working} title={working ? 'Wait for the turn to finish' : 'Ask Claude to commit this work'}>
              COMMIT
            </button>
          )}
        </div>
        {nowText && <div className="rc-now-t">{nowText}</div>}
        {files}
      </div>
      <div className="rc-tl">
        {groups.map((g, gi) => {
          const live = gi === 0;
          return (
            <React.Fragment key={g.name}>
              <div className={`rc-mile${live ? ' live' : ''}`}>
                <span>{g.name}</span>
                <span className="rc-ln" />
                {live && working ? <StripWave kind="working" /> : <span className="rc-ct">{g.items.length || ''}</span>}
              </div>
              {g.items.map((it, i) => (
                <Item key={`${it.at}-${i}`} it={it} />
              ))}
            </React.Fragment>
          );
        })}
        {!rec?.read && (
          <div className="rc-empty">
            {rec?.reading ? (
              <>Reading this conversation{'…'}</>
            ) : (
              <>
                {items.length ? 'Earlier turns are not in the record yet.' : 'Decisions, changes of direction and commits land here after each turn.'}{' '}
                <button className="link" onClick={read}>
                  Read this conversation
                </button>
                {reading && <div className="err">{reading}</div>}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
