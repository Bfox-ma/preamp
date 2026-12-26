/** Project tools for agents (projectTool), map purposes, claims, session records and refined names (docs/systems/projects.md). */
import { requestEnv } from './secrets';
import { repoRootOf, DEMO, folderKey, type Lane, laneName, lanes, noClaude, customTitle, projectsDir, push, save, SNAPSHOT, storedTitle, win } from './index';
import { askName, sameConversation } from '../core/title';
import { claudeExecutable, cleanPrompt, type Entry, Session, transcriptFile } from '../core/session';
import { freshMap, type MapData, mapSlice, recall } from './projecttools';
import type { ProjectAsk, ToolReply } from '../core/walkthrough';
import { addRecord, backfillPrompt, commitOf, milestonesOf, parseRecord, type RecordItem, type SessionRecord, type TurnText } from './record';
import { conversations, type SessionSummary } from './conversations';
import { accountEnv } from './accounts';
import { agoShort } from './briefing';
import createMapWorker from './map-worker?nodeWorker';
import { gitAt } from './ipc-files';
import { type CheckRun, healthOf, readSetup, recordRun, runCheck } from './projectsetup';
import { isAbsolute } from 'node:path';
import { oneShot } from '../core/oneshot';
import { handle, on, push as pushTo } from './ipc';
import { query } from '@anthropic-ai/claude-agent-sdk';
import { councilFor } from './council';
import { consult, spawn, waitFor, workWith } from './orchestrate';
import { goalAround, goalTool, workKey } from './goals';
import { linkTool, noteTool, watchTool } from './team';

// ---- project tools for agents (docs/systems/projects.md)
/** Projects whose check is running (run_check: one run per project at a time). */
const checking = new Set<string>();
/** Run the project's check in this session's folder and keep the result; undefined: one is already running there. */
export async function projectCheckRun(l: Lane, root: string, cmd: string): Promise<CheckRun | undefined> {
  const k = folderKey(root);
  if (checking.has(k)) return undefined;
  checking.add(k);
  push();
  try {
    // Under a goal the result is kept with the code it is about, for the sign-off.
    const work = goalAround(l) ? await workKey(l) : undefined;
    const { at, ok, ms, code, tail } = await runCheck(l.meta.cwd || root, cmd, 20 * 60_000);
    const r = { at, ok, ms, code, tail };
    if (!DEMO && !SNAPSHOT) recordRun(root, r);
    if (work) l.checked = { key: work.key, cmd, ok, at, ms };
    return r;
  } finally {
    checking.delete(k);
    push();
  }
}
/** Its project's check is running, whoever started it (Details' Check row and CHK lamp). */
export function isChecking(l: Lane): boolean {
  const root = checking.size ? repoRootOf(l) : undefined;
  return !!root && checking.has(folderKey(root));
}
/** Details' Check row: the project's check command and its last run; no command, no row. */
export type LaneCheck = { cmd?: string; last?: CheckRun };
handle('laneCheckInfo', (laneId: string): LaneCheck => {
  if (DEMO) {
    const ok = process.env.QUILL_VIEW !== 'details-open';
    return { cmd: 'npm run check', last: { at: Date.now() - 240_000, ok, ms: 4200, code: ok ? 0 : 1, tail: ok ? '' : 'tests/checkout.test.ts: expected 2 lines, got 3' } };
  }
  const l = lanes.find((x) => x.id === laneId);
  const root = l && repoRootOf(l);
  if (!root) return {};
  const cmd = readSetup(root).check;
  const last = healthOf(root).at(-1);
  return { cmd, last: last && { ...last, tail: last.tail.slice(-600) } };
});
on('runLaneCheck', (laneId: string) => {
  if (DEMO || SNAPSHOT) return;
  const l = lanes.find((x) => x.id === laneId);
  const root = l && repoRootOf(l);
  const cmd = root && readSetup(root).check;
  if (cmd) void projectCheckRun(l, root, cmd);
});
/** Build the code map in a worker (a big repo reads thousands of files): write saves map.md + map.json and answers the
 *  Markdown; without write (demo runs) the data comes back in memory. A fresh map is read without one. */
export function mapInWorker(root: string, head: string, files: string[], force: boolean, write: boolean): Promise<{ md?: string; data?: MapData }> {
  if (!force && write) {
    const md = freshMap(root, head);
    if (md) return Promise.resolve({ md });
  }
  return new Promise((res) => {
    let w: ReturnType<typeof createMapWorker>;
    try {
      w = createMapWorker({ workerData: { root, head, files, force, write } });
    } catch {
      return res({});
    }
    let done = false;
    const end = (v: { md?: string; data?: MapData }) => {
      if (done) return;
      done = true;
      res(v);
      void w.terminate();
    };
    w.once('message', (m: { ok: boolean; md?: string; data?: MapData }) => end(m.ok ? { md: m.md, data: m.data } : {}));
    w.once('error', () => end({}));
    w.once('exit', () => end({}));
  });
}
/** The check's recent trouble for the briefing: failing now (with the end of its output), or flaky. */
export function knownFailures(root: string): string {
  const runs = healthOf(root);
  const cmd = readSetup(root).check;
  if (!cmd || !runs.length) return '';
  const last = runs[runs.length - 1];
  const flips = runs.slice(-6).reduce((n, r, i, a) => n + (i && r.ok !== a[i - 1].ok ? 1 : 0), 0);
  if (!last.ok)
    return `Known failure: the project check \`${cmd}\` failed ${agoShort(last.at)} (before you started). Do not chase it unless it is your task; say whether your change fixes or worsens it. The end of its output:\n${last.tail.split('\n').slice(-15).join('\n')}`;
  if (flips >= 2) return `Known flaky: the project check \`${cmd}\` has flipped between pass and fail ${flips} times in its last ${Math.min(6, runs.length)} runs.`;
  return '';
}
/** Files another session in l's project claimed, by path (relative, lowercase), with who. */
function claimsAround(l: Lane): Map<string, string> {
  const root = repoRootOf(l);
  const out = new Map<string, string>();
  if (!root) return out;
  const k = folderKey(root);
  for (const o of lanes) if (o !== l && o.claims?.size && repoRootOf(o) && folderKey(repoRootOf(o)!) === k) for (const p of o.claims) out.set(p, laneName(o));
  return out;
}
const relKey = (root: string, p: string) => (isAbsolute(p) && p.toLowerCase().startsWith(root.toLowerCase()) ? p.slice(root.length + 1) : p).replace(/\\/g, '/').toLowerCase();
/** A session edited a file another session claimed: tell it once per file. */
export function warnClaims(l: Lane) {
  const s = l.session.state;
  // The first look (a restored session's history) only sets the mark: old edits are not news.
  const from = l.claimSeen;
  l.claimSeen = s.touched.length;
  if (from === undefined) return;
  const root = repoRootOf(l);
  if (!root || from >= s.touched.length) return;
  const others = claimsAround(l);
  if (!others.size) return;
  l.claimWarned ??= new Set();
  for (const p of s.touched.slice(from)) {
    const k = relKey(l.meta.root || root, p);
    const who = others.get(k);
    if (!who || l.claimWarned.has(k)) continue;
    l.claimWarned.add(k);
    l.session.tellClaude(`${who} claimed ${k} (claim_files) and may be editing it now. Check with ask_session before changing it further.`);
  }
}
export async function projectTool(l: Lane, a: ProjectAsk): Promise<ToolReply> {
  if (a.kind === 'env') return requestEnv(l, a);
  // The suggestions widget (Suggest.tsx): a session's one pinned card, any session.
  if (a.kind === 'pin') {
    if (a.clear) {
      l.pin = undefined;
      push();
      return { ok: true, text: 'Removed your card.' };
    }
    if (!a.title.trim()) return { ok: false, text: 'Give the card a title.' };
    let until: number | undefined;
    if (a.until) {
      const m = /^(\d{1,2}):(\d{2})$/.exec(a.until.trim());
      if (!m) return { ok: false, text: 'until is HH:MM (24h, local).' };
      const d = new Date();
      d.setHours(Number(m[1]), Number(m[2]), 0, 0);
      if (d.getTime() < Date.now() - 60_000) d.setDate(d.getDate() + 1);
      until = d.getTime();
    }
    const stay = (a.minutes ?? 120) * 60_000;
    l.pin = { title: a.title.trim().slice(0, 60), detail: a.detail?.trim().slice(0, 140), until, percent: a.percent, at: Date.now(), expires: Math.max(Date.now() + stay, (until ?? 0) + 5 * 60_000) };
    push();
    return { ok: true, text: 'Pinned. It shows at the top of Details; pin again to update it, clear: true when it no longer matters.' };
  }
  // Orchestration (ADR 0032) works in any folder: the session's own.
  if (a.kind === 'consult') return consult(l, a);
  if (a.kind === 'work') return workWith(l, a);
  if (a.kind === 'spawn') return spawn(l, a);
  if (a.kind === 'wait') return waitFor(l, a);
  if (a.kind === 'watch') return watchTool(l, a);
  if (a.kind === 'link') return linkTool(l, a);
  if (a.kind === 'note') return noteTool(l, a);
  if (a.kind === 'goal') return goalTool(l, a);
  // The Council works in any folder: the session's own.
  if (a.kind === 'council') return councilFor(l.meta.cwd, laneName(l), a.question, a.rounds, l.meta.accountId);
  const root = repoRootOf(l);
  if (!root) return { ok: false, text: 'This session is not in a project folder (start it in one).' };
  const git = gitAt(root);
  if (a.kind === 'recall') {
    const commits = (await git(['log', '-n', '400', '--date=short', '--format=%h %ad %s']).catch(() => '')).split('\n').filter(Boolean);
    const convs = await conversations(projectsDir(), root, 'repo', false).catch(() => [] as SessionSummary[]);
    const text = await recall(a.query, {
      commits,
      conversations: convs.filter((c) => c.id !== l.session.state.sessionId).map((c) => ({ title: c.title, at: c.modified, file: transcriptFile(c.id, c.cwd) })),
    });
    return { ok: true, text };
  }
  if (a.kind === 'map') {
    const head = (await git(['rev-parse', 'HEAD']).catch(() => '')).trim() || 'no-commits';
    const files = (await git(['ls-files']).catch(() => '')).split('\n').filter(Boolean);
    const { md } = await mapInWorker(root, head, files, false, true);
    return md ? { ok: true, text: mapSlice(md, a.path) } : { ok: false, text: 'The code map could not be built.' };
  }
  if (a.kind === 'claim') {
    l.claims ??= new Set();
    const paths = a.paths.map((p) => relKey(l.meta.root || root, p)).filter(Boolean);
    if (a.release) {
      if (!paths.length) l.claims.clear();
      for (const p of paths) l.claims.delete(p);
      push();
      return { ok: true, text: `Released${paths.length ? ` ${paths.join(', ')}` : ' all your claims'}.` };
    }
    if (!paths.length) return { ok: false, text: 'Name the files to claim.' };
    const others = claimsAround(l);
    const clash = paths.filter((p) => others.has(p)).map((p) => `${p} (${others.get(p)})`);
    for (const p of paths) l.claims.add(p);
    push();
    return { ok: true, text: `Claimed ${paths.join(', ')}.${clash.length ? ` Already claimed by others: ${clash.join(', ')}; agree with them (ask_session) before editing those.` : ''}` };
  }
  if (a.kind === 'check') {
    const cmd = readSetup(root).check;
    if (!cmd) return { ok: false, text: 'This project has no check set ("check" in the repo\'s .claude/project.json). Run its tests or build yourself instead.' };
    const r = await projectCheckRun(l, root, cmd);
    if (!r) return { ok: false, text: 'The check is already running for this project; try again in a minute.' };
    return { ok: true, text: `\`${cmd}\` ${r.ok ? 'passed' : `failed (exit ${r.code})`} in ${Math.round(r.ms / 1000)}s.${r.ok ? '' : ` The end of its output:\n${r.tail.slice(-3000)}`}` };
  }
  return { ok: false, text: 'Unknown project tool.' };
}

/** What the chat draws from a reply (ADR 0027, Renderers.tsx), told to every new conversation in its briefing. */
export const RENDERER_NOTE =
  "This app's chat draws some reply patterns as controls. When you end a reply with questions for the user to pick from, put them in a fenced code block with the language `choices`, one question per line as `Question? | Option one | Option two` (two to five short options; the user can also type their own), and leave them out of the prose.";

/** A finished turn's commits go on the session's record once it has been quiet a while (record.ts; no model call: the
 *  per-turn Haiku pass was removed 2026-12-21, so milestones and decisions come only from Read this conversation). */
const RECORD_QUIET_MS = 45_000;
export function scheduleRecord(l: Lane) {
  if (l.recordTimer) clearTimeout(l.recordTimer);
  if (DEMO || SNAPSHOT || !repoRootOf(l)) return;
  l.recordTimer = setTimeout(() => void recordCommits(l), RECORD_QUIET_MS);
}
async function recordCommits(l: Lane) {
  l.recordTimer = undefined;
  const s = l.session.state;
  const root = repoRootOf(l);
  if (!root || !s.sessionId || s.busy || !lanes.includes(l)) return;
  const entries = s.entries;
  if (l.recordAt === entries.length) return;
  const from = l.recordAt !== undefined && l.recordAt < entries.length ? l.recordAt : 0;
  l.recordAt = entries.length;
  const sid = s.sessionId;
  const commits = await commitsIn(root, entries.slice(from));
  if (!commits.length) return;
  addRecord(sid, commits.map((c) => ({ ...c, milestone: milestonesOf(sid).at(-1) ?? 'This session' })));
  notifyRecord(sid);
}

/** Commits a stretch of the transcript made, from its own git commit calls (record.ts). A quiet commit (-q prints
 *  nothing) is found in the log by its time: committed between the call's start and its end. */
async function commitsIn(root: string, entries: readonly Entry[]): Promise<Omit<RecordItem, 'milestone'>[]> {
  const out: Omit<RecordItem, 'milestone'>[] = [];
  const quiet: { from: number; to: number }[] = [];
  for (const e of entries) {
    if (e.kind !== 'tools') continue;
    for (const c of e.calls) {
      if (c.status !== 'ok' || !/^(Bash|PowerShell)$/.test(c.name)) continue;
      const arg = `${c.arg ?? ''} ${c.summary ?? ''}`;
      const got = commitOf(arg, [c.result?.summary ?? '', ...(c.result?.body ?? [])].join('\n'));
      if (got) out.push({ at: c.at.getTime(), kind: 'commit', ...got });
      else if (/\bgit\b[^\n]*\bcommit\b/.test(arg)) quiet.push({ from: c.at.getTime() - 2000, to: c.at.getTime() + (c.ms ?? 120_000) + 5000 });
    }
  }
  if (quiet.length) {
    const log = await gitAt(root)(['log', '-n', '80', '--shortstat', '--format=%x1e%h%x09%ct%x09%s']).catch(() => '');
    for (const part of log.split('\x1e').slice(1)) {
      const [head, ...rest] = part.split('\n');
      const [hash, ct, ...subj] = head.split('\t');
      const t = Number(ct) * 1000;
      if (!quiet.some((q) => t >= q.from && t <= q.to) || out.some((o) => o.hash === hash)) continue;
      const f = /(\d+) files? changed/.exec(rest.join('\n'));
      out.push({ at: t, kind: 'commit', hash, text: subj.join('\t'), files: f ? Number(f[1]) : undefined });
    }
  }
  return out;
}
/** The end of the last reply before entries[i] (what options it offered). */
function lastReplyBefore(entries: readonly Entry[], i: number): string {
  for (let j = i - 1; j >= 0; j--) {
    const e = entries[j];
    if (e.kind === 'assistant' && !e.narration) return e.text.slice(-1500);
    if (e.kind === 'user' && !e.steer) break;
  }
  return '';
}
const notifyRecord = (sid: string) => pushTo(win, 'record', sid);

/** Read this conversation: the record for a session that started before it existed, in stretches of 8 turns. */
export const reading = new Set<string>();
export async function readWholeRecord(l: Lane): Promise<{ ok: boolean; error?: string }> {
  const s = l.session.state;
  const sid = s.sessionId;
  const root = repoRootOf(l) || l.meta.root;
  if (!sid || !root) return { ok: false, error: 'Nothing to read yet.' };
  if (noClaude()) return { ok: false, error: 'Claude is not set up.' };
  if (reading.has(sid)) return { ok: true };
  reading.add(sid);
  notifyRecord(sid);
  try {
    const entries = s.entries;
    const turns: (TurnText & { at: number; from: number; to: number })[] = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.kind !== 'user' || e.steer) continue;
      let j = i + 1;
      while (j < entries.length && !(entries[j].kind === 'user' && !(entries[j] as { steer?: boolean }).steer)) j++;
      const reply = entries
        .slice(i + 1, j)
        .filter((x): x is Extract<Entry, { kind: 'assistant' }> => x.kind === 'assistant' && !x.narration)
        .map((x) => x.text)
        .join('\n\n');
      turns.push({ ask: e.text, before: lastReplyBefore(entries, i), reply, at: e.at?.getTime() ?? 0, from: i, to: j });
    }
    let last = milestonesOf(sid).at(-1) ?? '';
    const found: [ReturnType<typeof parseRecord>, (typeof turns)[number]][] = [];
    for (let k = 0; k < turns.length; k += 8) {
      const part = turns.slice(k, k + 8);
      const r = await oneShot(root, backfillPrompt(part, milestonesOf(sid).slice(-6)), { model: 'haiku', env: accountEnv(l.meta.accountId) });
      let arr: unknown[] = [];
      try {
        const j = JSON.parse((r.text ?? '').replace(/^```(?:json)?\s*|\s*```$/g, ''));
        if (Array.isArray(j)) arr = j;
      } catch {
        /* this stretch adds commits only */
      }
      part.forEach((t, n) => {
        const rec = parseRecord((arr[n] ?? {}) as Record<string, unknown>, t.at, last);
        last = rec.milestone;
        found.push([rec, t]);
      });
      for (const [rec, t] of found.splice(0)) {
        const commits = (await commitsIn(root, entries.slice(t.from, t.to))).map((c) => ({ ...c, milestone: rec.milestone }));
        addRecord(sid, [...rec.items, ...commits], undefined, rec.milestone, t.at);
      }
      notifyRecord(sid);
    }
    addRecord(sid, [], true);
    l.recordAt = entries.length;
    return { ok: true };
  } finally {
    reading.delete(sid);
    notifyRecord(sid);
  }
}
export type { RecordItem };
export type RecordWire = SessionRecord & { reading: boolean; result?: string; resultAt?: number };

export async function refineName(l: Lane) {
  const users = l.session.state.entries.filter((e) => e.kind === 'user');
  if (l.name || l.autoName || l.titling || customTitle(l) || storedTitle(l) || users.length < 1 || noClaude()) return;
  l.titling = true;
  // A /clear or another conversation loaded during an await: this one's title must not name it.
  const same = sameConversation(l.session);
  const wanted = () => !l.name && !customTitle(l) && lanes.includes(l) && same();
  const asks = users.slice(0, 3).map((e) => ('text' in e ? e.text : '').slice(0, 400));
  const lastReply = [...l.session.state.entries].reverse().find((e) => e.kind === 'assistant');
  const prompt =
    `Give a title for this coding session: 2 to 5 words, plain words, no quotes, no punctuation at the end, no emoji.` +
    ` Project folder: ${l.meta.root}.\nThe user asked:\n${asks.map((a) => `- ${a}`).join('\n')}\n` +
    (lastReply && 'text' in lastReply ? `Latest reply (start): ${lastReply.text.slice(0, 300)}\n` : '') +
    `Reply with only the title.`;
  try {
    const read = async () => void (l.session instanceof Session && (await l.session.readTitle()));
    const title = await askName(read, wanted, async () => {
      let out = '';
      for await (const m of query({
        prompt,
        options: {
          model: 'haiku',
          maxTurns: 1,
          tools: [],
          settingSources: [],
          persistSession: false,
          settings: { disableAllHooks: true },
          systemPrompt: 'You name coding sessions. Reply with only a 2-5 word title.',
          pathToClaudeCodeExecutable: claudeExecutable(),
          env: { ...process.env, ...accountEnv(l.meta.accountId) },
        },
      })) {
        if (m.type === 'result' && m.subtype === 'success') out = m.result;
      }
      return cleanPrompt(out).replace(/["'`*_#]/g, '').replace(/\s+/g, ' ').replace(/[.:;,!]+$/, '').trim();
    });
    if (title && title.length <= 60) {
      l.autoName = title;
      push();
      save();
    }
  } catch {
    /* keep the prompt-based name */
  } finally {
    l.titling = false;
  }
}
