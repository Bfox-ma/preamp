// Real-SDK check of the orchestration tools (ADR 0032, docs/systems/orchestration.md), about a cent on Haiku. A Claude
// session in an empty temp folder gets the app's tools with a stub host: it must spawn a worker, wait for it, inspect
// it, watch it, add to the team note and report the branch the wait gave back, with the right arguments and no SDK permission prompt (the host does its
// own asking). A worker session must not be offered spawn_agent. The host side (worktrees, the box, real workers) is
// in src/main/orchestrate.ts; this checks what the agent sees.
// Usage: npx tsx scripts/check-orchestration.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Session } from '../src/core/session.js';
import type { ProjectAsk } from '../src/core/walkthrough.js';

async function run(worker: boolean, prompt: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'orch-'));
  const asks: ProjectAsk[] = [];
  const prompted: string[] = [];
  const s = new Session(cwd, {
    worker,
    onProject: async (a) => {
      asks.push(a);
      if (a.kind === 'spawn') return { ok: true, text: JSON.stringify({ session_id: 'l9', name: a.name ?? 'w1', engine: a.engine, folder: cwd, branch: 'wt/halibut', worktree: true }) };
      if (a.kind === 'wait')
        return { ok: true, text: JSON.stringify({ timed_out: false, completed: [{ id: 'l9', name: 'w1', engine: 'codex', status: 'done', summary: 'Wrote hello.txt.', files_changed: ['hello.txt'], branch: 'wt/halibut', ahead: 1 }], still_running: [], waiting_on_user: [] }) };
      if (a.kind === 'watch') return { ok: true, text: `Watching ${a.session}. End your turn, do not poll.` };
      if (a.kind === 'note') return { ok: true, text: 'Saved (40 of 16000 characters).' };
      if (a.kind === 'work') return { ok: true, text: 'w1 [l9]: Codex, finished its turn\nEdited: hello.txt' };
      return { ok: false, text: 'not in this check' };
    },
  });
  s.subscribe(() => {
    const p = s.state.pending;
    if (!p) return;
    prompted.push(p.tool);
    p.answer('deny');
  });
  s.setPermissionMode('default');
  s.setEffort('low');
  s.setModel(process.env.SMOKE_MODEL ?? 'haiku');
  await s.send(prompt);
  while (s.state.busy) await new Promise((r) => setTimeout(r, 200));
  const replies = s.state.entries.filter((e) => e.kind === 'assistant').map((e) => (e as { text: string }).text);
  const rows = s.state.entries.flatMap((e) => (e.kind === 'tools' ? e.calls.map((c) => `${c.label}(${c.arg})`) : []));
  const cost = s.state.costUsd;
  s.dispose();
  for (let i = 0; i < 10; i++) {
    try {
      rmSync(cwd, { recursive: true, force: true });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  return { asks, prompted, rows, reply: replies[replies.length - 1] ?? '', cost };
}

async function main() {
  const a = await run(
    false,
    'Using only your tools: 1) spawn_agent with engine codex, name "w1", task "Write hello.txt containing hi"; 2) wait_for_sessions for that session id; 3) work_with_session inspect "w1" with its last 3 turns; 4) watch_session "w1" for errors only; 5) team_note append "API is frozen". Then reply with just the branch name the wait reported.',
  );
  console.log('orchestrator rows:', a.rows.join(' | '));
  console.log('asks:', a.asks.map((x) => x.kind).join(', '), '| reply:', a.reply.slice(0, 120), '| prompted:', a.prompted.join(', ') || '(none)');
  const spawn = a.asks.find((x) => x.kind === 'spawn');
  const wait = a.asks.find((x) => x.kind === 'wait');
  const okA =
    !!spawn &&
    spawn.kind === 'spawn' &&
    spawn.engine === 'codex' &&
    /hello\.txt/.test(spawn.task) &&
    !!wait &&
    wait.kind === 'wait' &&
    wait.sessions.includes('l9') &&
    a.asks.some((x) => x.kind === 'work' && x.action === 'inspect' && x.turns === 3) &&
    a.asks.some((x) => x.kind === 'watch' && x.active && x.events?.join() === 'error') &&
    a.asks.some((x) => x.kind === 'note' && x.action === 'append' && /frozen/.test(x.content ?? '')) &&
    a.prompted.length === 0 &&
    /halibut/i.test(a.reply);
  const b = await run(true, 'Is any of the tools spawn_agent, watch_session or link_sessions (any server prefix) available to you right now? Do not call any tool. Reply with just yes or no.');
  console.log('worker reply:', b.reply.slice(0, 80), `| cost $${(a.cost + b.cost).toFixed(3)}`);
  const okB = /\bno\b/i.test(b.reply) && !b.asks.some((x) => x.kind === 'spawn');
  console.log(okA && okB ? 'PASS' : `FAIL (orchestrator ${okA ? 'ok' : 'failed'}, worker ${okB ? 'ok' : 'failed'})`);
  process.exit(okA && okB ? 0 : 1);
}
void main();
