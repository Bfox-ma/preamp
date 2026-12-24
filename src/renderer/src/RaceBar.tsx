// The comparison bar under two racing sessions (/race, ADR 0034): each racer's agent, state, what it changed and its
// check, with Merge on each. It shows only while both sessions of a race are open.
import React, { useState } from 'react';
import type { RaceWire } from '../../main/race';

type Side = RaceWire['sides'][number];

/** Where a racer stands, in a word or two, and the lamp it lights. */
function standing(s: Side, waiting: boolean, check?: string): { text: string; lamp: string } {
  if (waiting) return { text: 'needs you', lamp: 'waiting' };
  if (s.state === 'working') return { text: 'working', lamp: 'working' };
  if (s.state === 'checking') return { text: 'checking', lamp: 'working' };
  if (s.failed) return { text: 'stopped with an error', lamp: 'error' };
  if (!s.files) return { text: 'changed nothing', lamp: 'idle' };
  if (s.check) return s.check.ok ? { text: `check passed ${Math.round(s.check.ms / 1000)}s`, lamp: 'done' } : { text: s.check.timedOut ? 'check timed out' : 'check failed', lamp: 'error' };
  return { text: check ? 'done' : 'done, no check set', lamp: 'done' };
}

export const RaceBar = React.memo(function RaceBar({ race, waiting, say }: { race: RaceWire; /** Lane ids with a box open, joined by a space. */ waiting: string; say: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const merge = (s: Side) => {
    if (busy || s.block) return;
    setBusy(true);
    void window.quill.raceMerge(s.laneId).then((err) => err && say(err), () => {}).finally(() => setBusy(false));
  };
  const asks = waiting.split(' ');
  return (
    <section className="race-bar" aria-label={`Race: ${race.prompt}`}>
      {race.sides.map((s) => {
        const at = standing(s, asks.includes(s.laneId), race.check);
        return (
          <div key={s.laneId} className="race-side" title={race.prompt}>
            <span className={`hf-lamp ${at.lamp}`} aria-hidden="true" />
            <span className="race-who">{s.engine}</span>
            <span className={`race-at${at.lamp === 'error' ? ' err' : ''}`}>{at.text}</span>
            {s.files > 0 && (
              <span className="race-n">
                <span className="ok">+{s.add}</span> <span className="err">{'−'}{s.del}</span> <span className="dim">{s.files} {s.files === 1 ? 'file' : 'files'}</span>
              </span>
            )}
            <button className="chip" aria-disabled={busy || !!s.block} title={s.block ?? `Merge ${s.engine}'s branch; asks what to do with the other first`} onClick={() => merge(s)}>
              Merge
            </button>
          </div>
        );
      })}
    </section>
  );
});
