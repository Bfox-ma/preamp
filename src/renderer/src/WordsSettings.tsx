// Settings > Words: what the working line says while Claude works and the verb on the turn's end line, each
// from your list, Claude Code's, or both. A live preview on top, then one card per list: source, add, rows you
// can edit or remove. Saved on every change (words.json in main, src/core/words.ts).
import React, { useEffect, useRef, useState } from 'react';
import { cleanList, pickWord, wordPool, type Words, type WordSource } from '../../core/words';
import { TURN_VERBS } from '../../core/tools';
import { waveLongFrame } from '../../core/wave';
import { SPINNER_VERBS, useWords } from './verbs';
import { useTick } from './Agents';
import { WaveDots } from './SessionList';
import { Ro } from './ui';
import { Ico } from './icons';

const FROM: [WordSource, string, string][] = [
  ['mine', 'Mine', 'Only your words'],
  ['both', 'Mix', "Yours and Claude Code's together"],
  ['claude', 'Claude', "Claude Code's own words"],
];

/** The preview: the real working line and turn line, ticking, with the words a turn would get. */
function Preview({ w, seed, onShuffle }: { w: Words; seed: number; onShuffle: () => void }) {
  useTick(true, 120);
  const verb = pickWord(wordPool(w.thinking, SPINNER_VERBS, w.thinkingFrom), seed) || SPINNER_VERBS[0];
  const done = pickWord(wordPool(w.done, TURN_VERBS, w.doneFrom), seed * 7 + 3) || 'Worked';
  return (
    <section className="wd-rack wd-prev-rack" data-label="Preview">
      <div className="wd-rh">
        <b>As it shows</b>
        <span>a random pick from what is in use</span>
      </div>
    <div className="wd-prev">
      <div className="wd-prev-tx transcript">
        <div className="working-line" aria-label={`${verb}…`}>
          <span className="star" aria-hidden="true">
            <WaveDots frame={waveLongFrame(Date.now())} />
          </span>
          <span className="verb">{verb}{'…'}</span>
          <span className="dim">
            <Ro text="12s" /> <span className="wl-sep">{'·'}</span> {'↓'} <Ro text="1.2k" /> tokens
          </span>
        </div>
        <div className="turn-sum">
          <span className="turn-body">
            <span className="hf-label">{done}</span>
            <Ro text="41s" />
          </span>
        </div>
      </div>
      <button className="hf-keybtn wd-shuffle" onClick={onShuffle} title="Another pick">
        <Ico n="sync" /> Shuffle
      </button>
    </div>
    </section>
  );
}

/** One editable row: click to edit in place (Enter keeps, Esc drops), x removes. */
function WordRow({ word, onSave, onRemove }: { word: string; onSave: (w: string) => void; onRemove: () => void }) {
  const [edit, setEdit] = useState<string>();
  if (edit !== undefined)
    return (
      <div className="wd-row editing">
        <input
          className="wd-row-in"
          autoFocus
          data-own-esc
          value={edit}
          onChange={(e) => setEdit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (onSave(edit), setEdit(undefined));
            else if (e.key === 'Escape') (e.stopPropagation(), setEdit(undefined));
          }}
          onBlur={() => (onSave(edit), setEdit(undefined))}
        />
      </div>
    );
  return (
    <div className="wd-row">
      <span className="wd-lamp mine" />
      <button className="wd-row-text" title="Click to edit" onClick={() => setEdit(word)}>
        {word}
      </button>
      <button className="wd-row-x" aria-label={`Remove ${word}`} title="Remove" onClick={onRemove}>
        <Ico n="close" size={11} />
      </button>
    </div>
  );
}

function WordCard({
  label,
  title,
  hint,
  list,
  from,
  claude,
  onList,
  onFrom,
}: {
  label: string;
  title: string;
  hint: string;
  list: string[];
  from: WordSource;
  claude: readonly string[];
  onList: (list: string[]) => void;
  onFrom: (from: WordSource) => void;
}) {
  const [add, setAdd] = useState('');
  const [clearing, setClearing] = useState(false);
  useEffect(() => {
    if (!clearing) return;
    const t = setTimeout(() => setClearing(false), 3000);
    return () => clearTimeout(t);
  }, [clearing]);
  const listEl = useRef<HTMLDivElement>(null);
  // New words go on top, where you can see them land; a paste of many lines adds them all.
  const addWords = (text: string) => {
    const fresh = cleanList(text.split(/\r?\n/));
    if (!fresh.length) return;
    onList(cleanList([...fresh, ...list]));
    setAdd('');
    listEl.current?.scrollTo({ top: 0 });
  };
  const unused = from === 'claude';
  const status = unused
    ? `Not in use: Claude Code's ${claude.length} are`
    : !list.length
      ? `Empty: Claude Code's ${claude.length} are used`
      : from === 'both'
        ? `${list.length} yours + ${claude.length} Claude Code's`
        : `${list.length} ${list.length === 1 ? 'word' : 'words'}`;
  return (
    <section className={`wd-card wd-rack${unused ? ' unused' : ''}`} data-label={label}>
      {/* One line: the title (its hint in the tooltip), what it holds and which words it uses. */}
      <div className="wd-card-head" title={hint}>
        <div className="wd-title">{title}</div>
        <span className="wd-sub">
          {list.length ? `${list.length} yours · ` : ''}
          {claude.length} Claude Code
        </span>
        <div className="wd-from" role="radiogroup" aria-label={`${title}: which words`}>
          {FROM.map(([k, label, tip]) => (
            <button key={k} role="radio" aria-checked={from === k} title={tip} className={from === k ? 'on' : undefined} onClick={() => onFrom(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="wd-add">
        <Ico n="plus" />
        <input
          value={add}
          placeholder="Add a phrase…"
          title="Enter adds it; paste many lines to add them all"
          spellCheck={false}
          onChange={(e) => setAdd(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addWords(add))}
          onPaste={(e) => {
            const t = e.clipboardData.getData('text');
            if (t.includes('\n')) (e.preventDefault(), addWords(t));
          }}
        />
      </div>
      <div className="wd-list" ref={listEl}>
        {list.length ? (
          list.map((x, i) => (
            <WordRow
              key={x}
              word={x}
              onSave={(v) => v.trim() !== x && onList(cleanList(list.map((y, j) => (j === i ? v : y))))}
              onRemove={() => onList(list.filter((_, j) => j !== i))}
            />
          ))
        ) : (
          <div className="wd-empty">No words of yours yet. Add one above.</div>
        )}
        {/* Claude Code's own words, read only, while they are in use (Mix or Claude). */}
        {from !== 'mine' &&
          claude.map((x) => (
            <div key={`cc-${x}`} className="wd-row cc">
              <span className="wd-lamp" />
              <span className="wd-row-text">{x}</span>
              <span className="wd-src">Claude Code</span>
            </div>
          ))}
      </div>
      <div className="wd-card-foot">
        <span className="wd-count">{status}</span>
        {list.length > 0 && (
          <button
            className={`link${clearing ? ' danger' : ''}`}
            onClick={() => {
              if (!clearing) return setClearing(true);
              setClearing(false);
              onList([]);
            }}
          >
            {clearing ? 'Confirm clear' : 'Clear'}
          </button>
        )}
      </div>
    </section>
  );
}

export function WordsSettings() {
  const w = useWords();
  const [seed, setSeed] = useState(() => Math.floor(Math.random() * 1e6));
  const save = (patch: Partial<Words>) => void window.quill.setWords({ ...w, ...patch });
  return (
    <div className="wd">
      <Preview w={w} seed={seed} onShuffle={() => setSeed((n) => n + 1 + Math.floor(Math.random() * 97))} />
      <div className="wd-cards">
        <WordCard
          label="Works"
          title="While Claude works"
          hint="The working line, one per turn."
          list={w.thinking}
          from={w.thinkingFrom}
          claude={SPINNER_VERBS}
          onList={(thinking) => save({ thinking })}
          onFrom={(thinkingFrom) => save({ thinkingFrom })}
        />
        <WordCard
          label="Ends"
          title="When a turn ends"
          hint="Past tense, under Claude's reply."
          list={w.done}
          from={w.doneFrom}
          claude={TURN_VERBS}
          onList={(done) => save({ done })}
          onFrom={(doneFrom) => save({ doneFrom })}
        />
      </div>
    </div>
  );
}
