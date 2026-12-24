// Dev aid: what agy acp says about its modes and config options (session/new), and whether
// session/set_config_option changes the thinking level. No prompt is sent.
import { AGY_MISSING, findAgy } from '../../src/core/agy';
import { AppServer } from '../../src/core/codex';
const s = new AppServer({ exe: findAgy(), args: ['acp'], name: 'Antigravity', missing: AGY_MISSING });
s.onNotify = (m, p) => p?.update?.sessionUpdate !== 'available_commands_update' && console.log('NOTIFY', m, JSON.stringify(p?.update ?? p).slice(0, 400));
await s.request('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
const r = await s.request('session/new', { cwd: process.cwd(), mcpServers: [] });
console.log('MODES', r.modes?.availableModes?.map((m: { id: string }) => m.id).join(', '));
console.log('CONFIG', r.configOptions?.map((o: { id: string; currentValue: string }) => `${o.id}=${o.currentValue}`).join(', '));
for (const [configId, value] of [['thought_level', 'low'], ['mode', 'auto']]) {
  const x = await s.request('session/set_config_option', { sessionId: r.sessionId, configId, value }).catch((e: Error) => ({ error: e.message }));
  console.log('SET', configId, value, JSON.stringify(x).slice(0, 600));
}
await new Promise((res) => setTimeout(res, 1500));
s.close();
process.exit(0);
