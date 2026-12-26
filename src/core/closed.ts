/*
 * What the app keeps about a conversation after its session closed (closed-names.json, src/main/closednames.ts): the
 * names only the app knew and when it closed. No disk here, so tests/closed.test.ts covers the rules.
 */

export type ClosedRecord = {
  name?: string;
  autoName?: string;
  closedAt: number;
  /** Last write, for mergeClosed(). A rename moves it and not closedAt. */
  at: number;
  /** Codex's and Antigravity's have no transcript file to look for. */
  engine?: 'codex' | 'antigravity';
};
export type ClosedRecords = Map<string, ClosedRecord>;

export const KEEP_CLOSED = 500;

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : undefined);
const time = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** The file as read: [id, record] pairs. A pair of any other shape is dropped, not repaired. */
export function readClosed(raw: unknown): ClosedRecords {
  const out: ClosedRecords = new Map();
  if (!Array.isArray(raw)) return out;
  for (const pair of raw) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string' || !/^[\w-]{1,128}$/.test(pair[0])) continue;
    const r = pair[1] as Record<string, unknown> | null;
    if (!r || typeof r !== 'object' || !time(r.closedAt) || !time(r.at)) continue;
    const name = text(r.name);
    const autoName = text(r.autoName);
    const engine = r.engine === 'codex' || r.engine === 'antigravity' ? r.engine : undefined;
    out.set(pair[0], { ...(name && { name }), ...(autoName && { autoName }), closedAt: r.closedAt, at: r.at, ...(engine && { engine }) });
  }
  return capClosed(out);
}

/** The KEEP_CLOSED closed last. */
export function capClosed(m: ClosedRecords, keep = KEEP_CLOSED): ClosedRecords {
  if (m.size <= keep) return m;
  return new Map([...m].sort(([, a], [, b]) => b.closedAt - a.closedAt).slice(0, keep));
}

/** Another window of the app may have written since: per conversation, the newer record. dropped: pruned here, which the file does not know yet. */
export function mergeClosed(a: ClosedRecords, b: ClosedRecords, dropped?: ReadonlySet<string>): ClosedRecords {
  const out = new Map([...a].filter(([id]) => !dropped?.has(id)));
  for (const [id, r] of b) if ((out.get(id)?.at ?? 0) <= r.at) out.set(id, r);
  return capClosed(out);
}

/**
 * Without the records of deleted transcripts. ids: every transcript there is. Unchanged when it knows none of them: that
 * is another CLAUDE_CONFIG_DIR, or an unreadable one, not a deletion of everything.
 */
export function pruneClosed(m: ClosedRecords, ids: { has(id: string): boolean }): ClosedRecords {
  const claude = [...m].filter(([, r]) => !r.engine);
  if (!claude.some(([id]) => ids.has(id))) return m;
  const out = new Map([...m].filter(([id, r]) => r.engine || ids.has(id)));
  return out.size === m.size ? m : out;
}
