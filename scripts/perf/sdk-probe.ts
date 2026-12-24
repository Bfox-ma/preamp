// Dev aid: time the SDK's transcript reader (what Session.load awaits) on a config dir. Prints counts only.
//   CLAUDE_CONFIG_DIR=<dir> npx tsx scripts/perf/sdk-probe.ts <sessionId> <cwd>
import { getSessionMessages, listSessions } from '@anthropic-ai/claude-agent-sdk';
const [id, dir] = process.argv.slice(2);
let t = performance.now();
const list = await listSessions({ dir, limit: 50 });
console.log('listSessions', list.length, Math.round(performance.now() - t) + 'ms', list.map((x) => x.sessionId.slice(0, 8) + ':' + x.fileSize).join(' '));
t = performance.now();
const msgs = await getSessionMessages(id, { dir });
console.log('getSessionMessages', msgs.length, 'msgs', Math.round(performance.now() - t) + 'ms', 'rss', Math.round(process.memoryUsage().rss / 1e6) + 'MB');
