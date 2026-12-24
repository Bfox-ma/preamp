// Later (prompt design L1): prompts saved in this session without sending, as a tier on top of the prompt shape.
// Collapsed it is one line (LATER, the count, the newest one); open (click or Alt+L on an empty prompt) it lists
// them: drag to reorder, Load puts one back in the box, Send sends it now, x removes it. A new one flashes SAVED.
// Kept per session by main (laterAdd / laterRemove / laterMove), saved with the session.
import React, { useState } from 'react';
import type { LaterItem } from '../../main/index';
import { Ico } from './icons';
import { ago } from './common';
import { useTick } from './instant';

export const LaterTier = React.memo(function LaterTier({
  laneId,
  items,
  open,
  fresh,
  onToggle,
  onLoad,
  onSend,
}: {
  laneId: string;
  items: LaterItem[];
  open: boolean;
  /** The id just saved: its row flashes SAVED for a moment. */
  fresh?: string;
  onToggle: () => void;
  onLoad: (text: string) => void;
  onSend: (text: string) => void;
}) {
  const [drag, setDrag] = useState<{ id: string; over: number }>();
  const keep = (e: React.MouseEvent) => e.preventDefault();
  if (!items.length) return null;
  if (!open)
    return (
      <button className="lt-tier lt-closed" tabIndex={-1} onMouseDown={keep} onClick={onToggle} title="Prompts saved for later in this session (Alt+L)">
        <span className="hf-label">Later</span>
        <span className="lt-n">{items.length}</span>
        <span className="lt-first">{oneLine(items[0].text)}</span>
        <Ico n="chevron-right" size={11} />
        <span className="hf-key lt-key">alt l</span>
      </button>
    );
  return (
    <div className="lt-tier lt-open" onMouseDown={(e) => (e.target as HTMLElement).closest('button') && keep(e)}>
      <button className="lt-head" tabIndex={-1} onClick={onToggle} title="Fold (Alt+L)">
        <span className="hf-label">Later</span>
        <span className="lt-n">{items.length}</span>
        <span className="lt-sub">saved for this session · drag to reorder</span>
        <span className="lt-grow" />
        <Ico n="chevron-down" size={11} />
        <span className="hf-key lt-key">alt l</span>
      </button>
      <div className="lt-list" role="list">
        {items.map((it, i) => (
          <div
            key={it.id}
            role="listitem"
            className={`lt-row${it.id === fresh ? ' lt-fresh' : ''}${drag && drag.over === i && drag.id !== it.id ? ' lt-over' : ''}`}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/x-quill-later', it.id);
              setDrag({ id: it.id, over: i });
            }}
            onDragOver={(e) => {
              if (!drag) return;
              e.preventDefault();
              if (drag.over !== i) setDrag({ ...drag, over: i });
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (drag && drag.id !== it.id) window.quill.laterMove(laneId, drag.id, i);
              setDrag(undefined);
            }}
            onDragEnd={() => setDrag(undefined)}
            title={it.text}
          >
            <span className="lt-grip" aria-hidden="true">⋮⋮</span>
            <span className="lt-text">{oneLine(it.text)}</span>
            {it.id === fresh ? <span className="lt-saved">Saved</span> : <Age at={it.at} />}
            <span className="lt-acts">
              <button className="lt-btn" tabIndex={-1} title="Put it in the prompt box to edit" onClick={() => onLoad(it.text)}>Load</button>
              <button className="lt-btn lt-pri" tabIndex={-1} title="Send it now" onClick={() => onSend(it.text)}>Send</button>
              <button className="lt-btn lt-x" tabIndex={-1} aria-label="Remove" title="Remove" onClick={() => window.quill.laterRemove(laneId, it.id)}>
                <Ico n="close" size={10} />
              </button>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
});

const oneLine = (t: string) => t.replace(/\s+/g, ' ').trim();

/** '2m ago', '1h ago': how long ago it was saved, on a minute tick (a leaf, so only it re-renders). */
function Age({ at }: { at: number }) {
  useTick(true, 60_000);
  return <span className="lt-age">{ago(at)}</span>;
}
