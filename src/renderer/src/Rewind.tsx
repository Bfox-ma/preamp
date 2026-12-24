// The rewind / fork confirmation (Esc Esc on a message, the message menu): what to restore, the summary guidance.
import React, { useEffect, useState } from 'react';
import { Modal, ModalClose } from './ui';

export type RewindAsk = {
  entryId: number;
  text: string;
  action: 'both' | 'files' | 'chat' | 'fork' | 'sumFrom' | 'sumUpTo';
  /** The engine keeps no file checkpoints (a Codex session): only the chat options are offered. */
  chatOnly?: boolean;
};
const REWIND_TITLE: Record<RewindAsk['action'], string> = {
  both: 'Rewind files and chat',
  files: 'Rewind files only',
  chat: 'Rewind chat only',
  fork: 'Fork from here',
  sumFrom: 'Summarize from here',
  sumUpTo: 'Summarize up to here',
};
/** The CLI's rewind menu, in its words and order (Cancel is its 'Never mind'). */
const REWIND_OPTIONS: [RewindAsk['action'], string][] = [
  ['both', 'Restore code and conversation'],
  ['chat', 'Restore conversation'],
  ['files', 'Restore code'],
  ['sumFrom', 'Summarize from here'],
  ['sumUpTo', 'Summarize up to here'],
];
/**
 * The /compact instructions for a summarize option. Claude Code's partial compaction isn't reachable
 * from the SDK, so the whole conversation is compacted with a focus that keeps the chosen part in detail.
 */
export function summarizeCommand(action: 'sumFrom' | 'sumUpTo', text: string, guidance: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  const q = one.length > 80 ? `${one.slice(0, 80).trimEnd()}...` : one;
  const focus =
    action === 'sumFrom'
      ? `Keep everything before my message "${q}" in full detail, and condense that message and everything after it into a short summary.`
      : `Condense everything before my message "${q}" into a short summary, and keep that message and everything after it in full detail.`;
  return `/compact ${focus}${guidance.trim() ? ` ${guidance.trim()}` : ''}`;
}
export function RewindDialog({ ask: start, onClose, onPrompt }: {
  ask: RewindAsk & { laneId: string };
  onClose: () => void;
  /** The old message goes back in a composer: this session's, or the fork's. */
  onPrompt: (laneId: string, text: string) => void;
}) {
  // 'Rewind...' opens on files + chat; the dialog picks files, chat or both.
  const [action, setAction] = useState(start.action);
  const ask = { ...start, action };
  const needsFiles = ask.action === 'both' || ask.action === 'files';
  const [preview, setPreview] = useState<{ ok: boolean; error?: string; files?: string[]; insertions?: number; deletions?: number } | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  /** The CLI's 'add context (optional)' for a summary. */
  const [guidance, setGuidance] = useState('');
  const summarize = ask.action === 'sumFrom' || ask.action === 'sumUpTo';
  const primary = React.useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (start.action !== 'fork' && !start.chatOnly) window.quill.rewindFiles(ask.laneId, ask.entryId, true).then(setPreview, (e) => setPreview({ ok: false, error: String(e) }));
  }, []);
  /** Files can't be checked: the only way on is rewinding the chat alone. */
  const filesBlocked = needsFiles && !!preview && !preview.ok;
  const run: RewindAsk['action'] = filesBlocked ? 'chat' : ask.action;
  const ready = !working && !(needsFiles && !preview);
  // Focus the main button once it can be pressed, so Enter confirms.
  useEffect(() => {
    if (ready && !summarize) primary.current?.focus();
  }, [ready, action]);
  const go = async () => {
    setWorking(true);
    setError('');
    try {
      if (run === 'both' || run === 'files') {
        const r = await window.quill.rewindFiles(ask.laneId, ask.entryId, false);
        if (!r.ok) return setError(r.error ?? 'Could not restore the files.');
      }
      if (run === 'both' || run === 'chat') {
        const text = await window.quill.rewindChat(ask.laneId, ask.entryId);
        if (text) onPrompt(ask.laneId, text);
      }
      if (run === 'fork') {
        const r = await window.quill.forkLane(ask.laneId, ask.entryId);
        if (r?.text) onPrompt(r.laneId, r.text);
      }
      if (run === 'sumFrom' || run === 'sumUpTo') window.quill.send(ask.laneId, summarizeCommand(run, ask.text, guidance));
      onClose();
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setWorking(false);
    }
  };
  const title = REWIND_TITLE[ask.action];
  const explain = {
    both: 'Files go back to how they were before this message, and the chat is cut back to here. The message goes back in the input, above anything you have typed.',
    files: 'Files go back to how they were before this message. The chat stays as it is.',
    chat: 'The chat is cut back to here; files stay as they are now. The message goes back in the input, above anything you have typed.',
    fork: 'A new session continues this chat from just before this message. This session and the files stay as they are. Both sessions work in the same folder.',
    sumFrom: 'Messages before this one stay in detail; this message and everything after it are condensed into a summary to free up context. Files stay as they are.',
    sumUpTo: 'Everything before this message is condensed into a summary to free up context; this message and everything after it stay in detail. Files stay as they are.',
  }[ask.action];
  const n = preview?.files?.length ?? 0;
  return (
    <Modal label={title} onClose={onClose} busy={working}>
        <div className="modal-head">
          <h2>{title}</h2>
          <ModalClose onClose={onClose} disabled={working} />
        </div>
        {start.action !== 'fork' && (
          <div className="rw-options" role="radiogroup" aria-label="What to do">
            {REWIND_OPTIONS.filter(([a]) => !start.chatOnly || a === 'chat').map(([a, label], i) => (
              <button key={a} role="radio" aria-checked={action === a} className={`sc-item${action === a ? ' sc-sel' : ''}`} disabled={working} onClick={() => setAction(a)}>
                <span className="sc-ptr">{action === a ? '❯' : ' '}</span>
                <span className="sc-num">{i + 1}.</span>
                <span className="sc-label">{label}</span>
              </button>
            ))}
          </div>
        )}
        <div className="quote">{ask.text.slice(0, 240)}{ask.text.length > 240 ? '...' : ''}</div>
        <p>{explain}</p>
        {summarize && (
          <>
            <input
              className="field"
              value={guidance}
              placeholder="add context (optional)"
              aria-label="Add context for the summary (optional)"
              disabled={working}
              autoFocus
              onChange={(e) => setGuidance(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void go();
                }
              }}
            />
            <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>Runs Claude Code&apos;s /compact with these instructions; the SDK can&apos;t cut the summary at one message the way the terminal does.</div>
          </>
        )}
        {needsFiles && !preview && <div className="faint" style={{ fontSize: 13 }}>Checking which files would change...</div>}
        {filesBlocked && <div className="warn" style={{ fontSize: 13 }}>Files can't be checked{preview?.error ? `: ${preview.error}` : '.'} You can still rewind the chat.</div>}
        {needsFiles && preview?.ok && (
          <div>
            {n ? (
              <>
                <div className="dim" style={{ fontSize: 13 }}>
                  Restores {n} {n === 1 ? 'file' : 'files'}
                  {preview.insertions !== undefined && <> · <span className="ok">+{preview.insertions}</span> <span className="err">−{preview.deletions}</span></>}
                </div>
                <div className="file-list">{preview.files!.map((f) => <div key={f} className="ellipsis" title={f}>{f}</div>)}</div>
              </>
            ) : (
              <div className="faint" style={{ fontSize: 13 }}>No file changes to undo.</div>
            )}
          </div>
        )}
        {error && <div className="err" style={{ marginTop: 8, fontSize: 13 }}>{error}</div>}
        <div className="modal-actions">
          <span className="grow" />
          <button className="btn lg ghost" disabled={working} onClick={onClose}>Cancel</button>
          <button ref={primary} className="btn lg accent" disabled={!ready} onClick={go}>
            {working ? 'Working...' : REWIND_TITLE[run]}
          </button>
        </div>
    </Modal>
  );
}
