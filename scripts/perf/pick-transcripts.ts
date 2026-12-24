// Find real transcripts with the most visible (top-level) messages, for a realistic big resume.
// Read-only: reads ~/.claude/projects through the SDK, prints ids, sizes and counts only (never content).
//   npx tsx scripts/perf/pick-transcripts.ts [maxFiles=40]
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
const root = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects');
const files: { id: string; dir: string; size: number; mtime: number }[] = [];
for (const d of readdirSync(root)) {
  let names: string[] = [];
  try { names = readdirSync(join(root, d)); } catch { continue; }
  for (const n of names) if (n.endsWith('.jsonl')) { const st = statSync(join(root, d, n)); files.push({ id: n.slice(0, -6), dir: d, size: st.size, mtime: st.mtimeMs }); }
}
const recent = Date.now() - 30 * 60_000; // skip transcripts still being written
const pick = files.filter((f) => f.mtime < recent).sort((a, b) => b.size - a.size).slice(0, +(process.argv[2] ?? 40));
for (const f of pick) {
  const t = performance.now();
  let n = -1;
  try { n = (await getSessionMessages(f.id)).filter((m) => !m.parent_tool_use_id).length; } catch { /* unreadable */ }
  console.log(JSON.stringify({ id: f.id, dir: f.dir, mb: +(f.size / 1e6).toFixed(1), msgs: n, ms: Math.round(performance.now() - t) }));
}
