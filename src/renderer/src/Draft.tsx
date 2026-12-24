import React, { createContext, useContext, useEffect, useState } from 'react';
import type { ToolCall } from '../../core/session';
import { draftEdited, draftMailto, draftText, type Draft } from '../../core/draft';
import { CallHead, callLamp, toolName } from './ui';

/*
 * Draft cards (ADR 0025, docs/systems/chat-transcript.md): the app's draft tool drawn as '● Draft(email to Dana)'
 * with an editable card under it. Edits stay per call for the app session (`edits`), and each change goes to the
 * session (draftEdit), which hands the current text to Claude ahead of the next prompt.
 */

/** The session whose transcript the card is in (draftEdit names it, ADR 0006). Empty outside a pane: edits stay local. */
export const DraftLane = createContext('');

/** Edited drafts by tool call id, for the app session: they survive scrolling (remounts) and pane switches. */
const edits = new Map<string, Draft>();

const KIND_LABEL: Record<Draft['kind'], string> = { email: 'Email draft', message: 'Message draft', text: 'Draft' };

/** A key-button that copies, reading 'Copied' for a moment after. */
function CopyKey({ label, text, primary }: { label: string; text: () => string; primary?: boolean }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <button className={`hf-keybtn draft-key${primary ? ' light' : ''}`} onClick={() => void navigator.clipboard.writeText(text()).then(() => setDone(true), () => {})}>
      {done ? 'Copied' : label}
    </button>
  );
}

/** One single-line field (To / Cc / Subject). */
function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="draft-field">
      <span className="hf-label draft-flabel">{label}</span>
      <input className="draft-input" value={value} spellCheck={label === 'Subject'} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** The editable card: the fields Claude filled, the body, and Copy / Copy all / Open in email app. */
function DraftCard({ id, original }: { id: string; original: Draft }) {
  const lane = useContext(DraftLane);
  const [d, setD] = useState<Draft>(() => edits.get(id) ?? original);
  const edited = draftEdited(d, original);
  const set = (patch: Partial<Draft>) => {
    const next = { ...d, ...patch };
    setD(next);
    edits.set(id, next);
    if (lane) window.quill.draftEdit(lane, id, draftText(next));
  };
  const [mail, setMail] = useState('');
  const openMail = () => {
    setMail('Opening…');
    void window.quill.openMailto(draftMailto(d)).then((ok) => {
      if (ok) return setMail('');
      void navigator.clipboard.writeText(draftText(d)).then(() => setMail("No email app answered; the draft is copied instead"), () => setMail('No email app answered'));
    });
  };
  const email = d.kind === 'email';
  return (
    <div className="draft-card">
      <div className="draft-top">
        <span className="hf-label">{KIND_LABEL[d.kind]}</span>
        <span className="hf-rule" />
        {edited && <span className="hf-label draft-edited">edited</span>}
      </div>
      {original.to !== undefined && <Field label={email ? 'To' : 'For'} value={d.to ?? ''} onChange={(to) => set({ to })} />}
      {original.cc !== undefined && <Field label="Cc" value={d.cc ?? ''} onChange={(cc) => set({ cc })} />}
      {original.subject !== undefined && <Field label="Subject" value={d.subject ?? ''} onChange={(subject) => set({ subject })} />}
      <textarea className="draft-body" value={d.body} spellCheck onChange={(e) => set({ body: e.target.value })} />
      <div className="draft-keys">
        <CopyKey label="Copy" text={() => d.body} primary />
        {(d.to || d.cc || d.subject) && <CopyKey label="Copy all" text={() => draftText(d)} />}
        {email && (
          <button className="hf-keybtn draft-key" onClick={openMail}>
            Open in email app
          </button>
        )}
        {mail && <span className="draft-note">{mail}</span>}
      </div>
    </div>
  );
}

/** The draft tool's row: its head as the CLI draws a call, then the card (a failed call draws as a plain row instead). */
export function DraftRow({ c }: { c: ToolCall & { draft: Draft } }) {
  return (
    <div className={`cli-tool st-${c.status} draft-row`}>
      <CallHead label={c.label ?? toolName(c.name)} arg={c.arg} lamp={callLamp(c.status)} />
      <DraftCard id={c.id} original={c.draft} />
    </div>
  );
}
