// The MCP servers in Codex's config.toml and Antigravity's JSON (mcpconfig.ts): names and on / off, nothing else.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAgyMcp, parseCodexMcp, readMcp } from '../src/core/mcpconfig';
import { WALK_SERVER } from '../src/core/tools';

describe('parseCodexMcp', () => {
  test('tables, their subtables, quoted names, enabled = false', () => {
    const toml = `
model = "gpt"
[mcp_servers.node_repl]
command = "node" # enabled = false
args = ["[mcp_servers.fake]"]
[mcp_servers.node_repl.env]
TOKEN = "secret"
enabled = false
[ mcp_servers."my.server" ]
url = "https://x"
enabled = false # off for now
[mcp_servers.${WALK_SERVER}]
url = "http://127.0.0.1"
[projects.'c:\\dev']
enabled = false
`;
    const got = parseCodexMcp(toml);
    assert.deepEqual(got, [{ name: 'node_repl', status: 'configured' }, { name: 'my.server', status: 'disabled' }]);
    assert.ok(!JSON.stringify(got).includes('secret'));
  });
  test('inline tables and dotted keys', () => {
    assert.deepEqual(parseCodexMcp('[mcp_servers]\na = { command = "x", enabled = false }\nb = { command = "enabled = false" }\nc.command = "y"\nc.enabled = false\n'), [
      { name: 'a', status: 'disabled' },
      { name: 'b', status: 'configured' },
      { name: 'c', status: 'disabled' },
    ]);
  });
  test('multi-line strings hide what looks like a table', () => {
    assert.deepEqual(parseCodexMcp('x = """\n[mcp_servers.no]\n"""\n[mcp_servers.yes]\ny = """one line"""\n[mcp_servers.also]\n').map((m) => m.name), ['yes', 'also']);
  });
  test('broken TOML never throws', () => {
    assert.deepEqual(parseCodexMcp('[mcp_servers.\n[[[\n= =\n[mcp_servers.ok]\ncommand ='), [{ name: 'ok', status: 'configured' }]);
    assert.deepEqual(parseCodexMcp(''), []);
  });
});

describe('parseAgyMcp', () => {
  test('mcpServers, disabled: true', () => {
    assert.deepEqual(parseAgyMcp(`{"mcpServers":{"db":{"command":"x","env":{"K":"secret"}},"web":{"url":"https://a//b","disabled":true},"${WALK_SERVER}":{}}}`), [
      { name: 'db', status: 'configured' },
      { name: 'web', status: 'disabled' },
    ]);
  });
  test('comments, trailing commas and a byte order mark are fine, as agy takes them', () => {
    assert.deepEqual(parseAgyMcp('\uFEFF{ // mine\n "mcpServers": { /* one */ "a": { "url": "https://x", }, }, }'), [{ name: 'a', status: 'configured' }]);
  });
  test('malformed or something else: nothing', () => {
    for (const s of ['', '{', '[]', 'null', '{"mcpServers":[1]}', '{"mcpServers":"x"}']) assert.deepEqual(parseAgyMcp(s), [], s);
    assert.deepEqual(parseAgyMcp('{"mcpServers":{"a":null}}'), [{ name: 'a', status: 'configured' }]);
  });
});

test('readMcp: a later file wins, missing files are skipped', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'quill-mcp-'));
  const user = join(dir, 'user.toml');
  const project = join(dir, 'project.toml');
  writeFileSync(user, '[mcp_servers.b]\n[mcp_servers.a]\n');
  writeFileSync(project, '[mcp_servers.b]\nenabled = false\n');
  assert.deepEqual(await readMcp([{ path: user, scope: 'user' }, { path: join(dir, 'none.toml'), scope: 'user' }, { path: project, scope: 'project' }], parseCodexMcp), [
    { name: 'a', status: 'configured', scope: 'user', file: user },
    { name: 'b', status: 'disabled', scope: 'project', file: project },
  ]);
});
