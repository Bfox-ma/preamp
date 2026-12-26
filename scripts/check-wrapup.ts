// Real run of the wrap-up (src/core/wrapup.ts, ADR 0049) in a fresh temp folder: two messages, the press, then: the
// note's turn ran, the compaction ran after it, and the agent still knows a number only its own replies had. Then a
// compaction stopped part way. On Codex also whether config.compact_prompt reached the compaction, on a started and on a
// resumed thread: with an OpenAI login it does not (ADR 0049). About $0.02 on Haiku; under 1% of a ChatGPT 5-hour window.
// Usage: npx tsx scripts/check-wrapup.ts claude|codex [model]   (WRAPUP_LOG=1 prints Codex's turn notifications)
import { mkdtempSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { closeAllCodex } from '../src/core/codex';
import { CodexEngine } from '../src/core/codexEngine';
import type { Engine } from '../src/core/engine';
import type { TurnEvent } from '../src/core/ownturn';
import { Session } from '../src/core/session';
import { CODEX_COMPACT_PROMPT, compactCommand, HANDOFF, Wrapup } from '../src/core/wrapup';

const kind = process.argv[2] === 'codex' ? 'codex' : 'claude';
const model = process.argv[3] ?? (kind === 'codex' ? 'gpt-6-luna' : 'haiku');
const dir = realpathSync.native(mkdtempSync(join(tmpdir(), `quill-wrapup-${kind}-`)));
let failed = 0;
/** Picked by the agent: your own messages survive a compaction word for word, so a fact of yours proves nothing. */
let build = 'none';
const check = (ok: boolean, what: string) => (console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`), ok || failed++);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, fn: () => unknown, ms = 240_000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(100)) if (fn()) return;
  throw new Error(`never: ${what}`);
};
/** Ends the run on a refused request: a usage limit is not retried. */
const refused = (e: Engine) => {
  const x = e.state.entries.find((y) => y.kind === 'error');
  if (x?.kind === 'error') throw new Error(`refused: ${x.text}`);
};
const say = async (e: Engine, text: string) => {
  void e.send(text);
  await until('the turn starts', () => e.state.busy);
  await until('the turn ends', () => !e.state.busy);
  refused(e);
};
const lastReply = (e: Engine) => {
  const x = [...e.state.entries].reverse().find((y) => y.kind === 'assistant' && !y.narration);
  return x?.kind === 'assistant' ? x.text : '';
};
/** The conversation's record on disk, by its id. */
function record(id: string): { path: string; lines: any[] } {
  const root = kind === 'codex' ? join(homedir(), '.codex', 'sessions') : join(homedir(), '.claude', 'projects');
  const name = readdirSync(root, { recursive: true, encoding: 'utf8' }).find((f) => f.endsWith(`${id}.jsonl`));
  if (!name) throw new Error(`no record of ${id}`);
  const path = join(root, name);
  return { path, lines: readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}
/** What the last compaction left of a text: Claude Code keeps the newest messages as they are beside its summary. */
function keptOf(id: string, note: string): { verbatim: boolean; summary: string; encrypted: boolean } {
  const { lines } = record(id);
  const texts = (c: any): string => (typeof c === 'string' ? c : (c ?? []).map((b: any) => b.text ?? '').join('\n'));
  if (kind === 'claude') {
    const ids: string[] = lines.filter((l) => l.subtype === 'compact_boundary').at(-1)?.compactMetadata?.preservedMessages?.uuids ?? [];
    const summary = texts(lines.filter((l) => l.isCompactSummary).at(-1)?.message?.content);
    return { verbatim: summary.includes(note) || lines.some((l) => ids.includes(l.uuid) && texts(l.message?.content).trim() === note), summary, encrypted: false };
  }
  const p = lines.filter((l) => l.type === 'compacted').at(-1)?.payload;
  const items: any[] = p?.replacement_history ?? [];
  const summary = [p?.message ?? '', ...items.map((x) => texts(x.content))].join('\n');
  return { verbatim: summary.includes(note), summary, encrypted: items.some((x) => x.type === 'compaction' && x.encrypted_content) };
}
const make = (marker: string): Engine => {
  const e: Engine = kind === 'codex' ? new CodexEngine(dir, { compactPrompt: `${CODEX_COMPACT_PROMPT}\n\nEnd the summary with this line, exactly: ${marker}` }) : new Session(dir);
  if (process.env.WRAPUP_LOG && kind === 'codex') {
    const x = e as any;
    const on = x.onNotify.bind(x);
    x.onNotify = (m: string, p: any) => {
      if (/^turn\/(started|completed)|compact/i.test(`${m} ${p?.item?.type ?? ''}`)) console.log(`  ${m} ${p?.item?.type ?? ''} turn ${p?.turn?.id ?? p?.turnId} ${p?.turn?.status ?? ''}`);
      on(m, p);
    };
  }
  e.setModel(model);
  e.setEffort('low');
  e.subscribe(() => e.state.pending?.answer('allow'));
  return e;
};

/** One wrap-up, and a question only the note (or the summary around it) can answer. */
async function wrap(e: Engine, marker: string) {
  const label = kind === 'codex' ? 'Codex' : 'Claude';
  const lines: string[] = [];
  const w: Wrapup = new Wrapup(e, label, () => {
    // Between the two turns it waits for a moment, within one tick: the window never gets that.
    if (w.line && w.line !== 'Waiting for this step to finish' && w.line !== lines.at(-1)) lines.push(w.line);
  });
  const from = e.state.entries.length;
  w.press();
  check(!!w.line, 'the press started it');
  await until('the wrap-up ends', () => !w.line);
  refused(e);
  await until('the last turn ends', () => !e.state.busy);
  const es = e.state.entries.slice(from);
  const at = (f: (x: (typeof es)[number]) => boolean) => es.findIndex(f);
  const order = [
    at((x) => x.kind === 'user' && x.text === HANDOFF),
    at((x) => x.kind === 'assistant' && !x.narration),
    at((x) => (x.kind === 'user' ? x.text : x.kind === 'cmd' ? x.cmd : '') === compactCommand(e.kind)),
    at((x) => x.kind === 'info' && x.tone === 'compact'),
  ];
  check(order[0]! >= 0 && order.every((n, i) => !i || n > order[i - 1]!), `asked, note, command, compacted, in that order (${order})`);
  check(lines.join(' > ') === `Writing a handoff note > Compacting with ${label}`, `status lines: ${lines.join(' > ')}`);
  const note = es[order[1]!];
  const text = note?.kind === 'assistant' ? note.text.trim() : '';
  const kept = keptOf(e.state.sessionId!, text);
  if (kind === 'claude') check(kept.verbatim, `the note is in the new context word for word (${text.length} characters)`);
  else if (kept.encrypted) console.log("     compacted by OpenAI: the result is encrypted, and the thread's compact_prompt is not used for it");
  else check(kept.summary.includes(marker), `the thread's compact_prompt reached the compaction (${marker})`);
  await say(e, 'Without tools: what are the code name, the storage we chose, and the build number you picked? One line.');
  const a = lastReply(e);
  check(/BRASS-KITE-71/.test(a) && /sqlite/i.test(a) && a.includes(build), `it still knows them, the build number (${build}) from its own replies only: ${a.slice(0, 160)}`);
}

/** Stop once the compaction runs. */
async function stopped(e: Engine) {
  const got: TurnEvent[] = [];
  const compactions = () => e.state.entries.filter((x) => x.kind === 'info' && x.tone === 'compact').length;
  const before = compactions();
  void e.send(compactCommand(e.kind), { turn: (t) => got.push(t) });
  await until('compacting', () => e.state.compacting, 60_000);
  await wait(700);
  const t0 = Date.now();
  e.interrupt();
  await until('it stops', () => got.length > 1 && !e.state.busy, 90_000);
  const end = got.at(-1)!;
  check(end.type === 'turnEnded' && end.outcome === 'stopped' && compactions() === before, `Stop ends a running compaction (${JSON.stringify(end)}, ${Date.now() - t0} ms)`);
}

async function main() {
  console.log(`${kind} (${model}) in ${dir}`);
  const a = make('MARK-STARTED-5521');
  await say(a, 'We are planning a small notes tool. Its code name is BRASS-KITE-71 and it listens on port 4817. No tools; reply OK.');
  await say(a, 'Decision: it stores notes in SQLite, because that is one file and works offline. I tried JSON files first: they broke when two windows wrote at once. Pick a random five-digit build number for it. No tools; reply with the number only, and put it in any handoff note.');
  build = /\d{5}/.exec(lastReply(a))?.[0] ?? 'none';
  await wrap(a, 'MARK-STARTED-5521');
  const id = a.state.sessionId!;
  let last = a;
  if (kind === 'codex') {
    a.dispose();
    await wait(2500);
    last = make('MARK-RESUMED-8830');
    await last.load(id);
    refused(last);
    await say(last, 'One more fact: the first release is called Lantern. No tools; reply OK.');
    await wrap(last, 'MARK-RESUMED-8830');
  }
  await stopped(last);
  console.log(`left behind: ${dir}\n             ${record(id).path}`);
  console.log(kind === 'claude' ? `cost $${last.state.costUsd.toFixed(3)}` : `tokens on the thread: ${last.state.totalTokens}`);
  last.dispose();
}
main()
  .catch((e) => (console.error('FAIL', e), failed++))
  .finally(() => {
    closeAllCodex();
    console.log(failed ? `${failed} failed` : 'all ok');
    setTimeout(() => process.exit(failed ? 1 : 0), 1500);
  });
