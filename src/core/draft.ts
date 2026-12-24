// Draft cards (ADR 0025): the app's display-only `draft` tool puts an email / message Claude wrote into an
// editable card in the transcript. Pure helpers shared by the session, main and the renderer (no SDK imports;
// the MCP tool itself is in walkthrough.ts, on the app's in-process server).

export type DraftKind = 'email' | 'message' | 'text';

/** What Claude drafted (the tool's input), and what the card edits. */
export type Draft = { kind: DraftKind; to?: string; cc?: string; subject?: string; body: string; title?: string };

const str = (v: unknown) => (typeof v === 'string' ? v : undefined);

/** The draft in a draft tool call's input (Claude's text; fields it left out stay out). */
export function draftOf(input: Record<string, unknown>): Draft {
  const k = str(input.kind);
  const kind: DraftKind = k === 'email' || k === 'message' ? k : 'text';
  const d: Draft = { kind, body: str(input.body) ?? '' };
  for (const f of ['to', 'cc', 'subject', 'title'] as const) {
    const v = str(input[f])?.trim();
    if (v) d[f] = v;
  }
  return d;
}

/** The row's argument and the name in notes: Claude's title, else 'email to Dana' / 'message'. */
export function draftTitle(d: Draft): string {
  if (d.title) return d.title;
  const who = d.to ? d.to.split(/[,;]/)[0].trim().replace(/\s*<.*>$/, '') : '';
  return who ? `${d.kind} to ${who}` : d.kind;
}

/** The draft as one text: To / Cc / Subject lines (those present), a blank line, the body. Copy all and Claude's note. */
export function draftText(d: Draft): string {
  const head = [d.to ? `To: ${d.to}` : '', d.cc ? `Cc: ${d.cc}` : '', d.subject ? `Subject: ${d.subject}` : ''].filter(Boolean);
  return head.length ? `${head.join('\n')}\n\n${d.body}` : d.body;
}

/** Whether the card's text differs from what Claude wrote. */
export function draftEdited(a: Draft, b: Draft): boolean {
  return (a.to ?? '') !== (b.to ?? '') || (a.cc ?? '') !== (b.cc ?? '') || (a.subject ?? '') !== (b.subject ?? '') || a.body !== b.body;
}

/** A mailto: link for an email draft (addresses comma-separated, everything else percent-encoded, CRLF line ends). */
export function draftMailto(d: Draft): string {
  const addrs = (v?: string) => (v ?? '').split(/[,;]/).map((a) => a.trim()).filter(Boolean).map(encodeURIComponent).join(',');
  const q = [d.cc ? `cc=${addrs(d.cc)}` : '', d.subject ? `subject=${encodeURIComponent(d.subject)}` : '', d.body ? `body=${encodeURIComponent(d.body.replace(/\r?\n/g, '\r\n'))}` : ''].filter(Boolean);
  return `mailto:${addrs(d.to)}${q.length ? `?${q.join('&')}` : ''}`;
}

/**
 * What rides ahead of the next prompt when the user edited a draft: the current text inside a hyphenated tag,
 * so cleanPrompt() drops it when the conversation is read back (the user never typed it).
 */
export function draftNote(title: string, text: string): string {
  return `<draft-edit title="${title.replace(/"/g, "'")}">\nThe user edited your draft in place. Its current text:\n${text}\n</draft-edit>`;
}

/** Drafts the user edited since the agent last saw them, by call id: they go ahead of the next prompt. */
export class DraftEdits {
  private edits = new Map<string, string>();
  /** The text the agent last saw, once an edit of it went out. */
  private seen = new Map<string, string>();
  /** The card's whole current text; back to what the agent last saw takes the edit back. */
  edit(id: string, text: string, d: Draft) {
    if (text === (this.seen.get(id) ?? draftText(d))) this.edits.delete(id);
    else this.edits.set(id, text);
  }
  get size() {
    return this.edits.size;
  }
  /** The edits as notes, each text now seen. A draft no longer in the conversation (rewound) has nothing to say. */
  take(find: (id: string) => Draft | undefined): string {
    const notes: string[] = [];
    for (const [id, text] of this.edits) {
      const d = find(id);
      if (!d) continue;
      this.seen.set(id, text);
      notes.push(draftNote(draftTitle(d), text));
    }
    this.edits.clear();
    return notes.join('\n');
  }
  clear() {
    this.edits.clear();
    this.seen.clear();
  }
}

/** Drops draftNote()s from a prompt read back from a transcript. */
export const DRAFT_NOTE_RE = /<draft-edit\b[^>]*>[\s\S]*?<\/draft-edit>\s*/g;

/** The tool description: when Claude should use it. */
export const DRAFT_DESCRIPTION = `Show the user a draft in an editable card in the chat: an email, a message, or other text meant to be sent or pasted somewhere else. The user can edit it in place, copy it, or open an email in their email app.

Use it whenever the user asks you to write, draft or compose an email, a message, a reply, a post, a PR description or similar text meant to be sent or pasted elsewhere. Put the full text in this tool (body, plus to / cc / subject for an email), not in your reply: do not repeat the draft in the chat. After the call, say one short line in the chat (for example what you assumed or what to fill in). Display only: it never sends anything.

If the user later edits the draft, their next message starts with a <draft-edit> note holding the edited text; treat that as the current version.`;
