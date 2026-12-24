// The app's own tools for a Codex session (docs/codex-plan.md, the MCP bridge). Claude gets them from an
// in-process SDK MCP server (walkServer in src/core/walkthrough.ts); Codex can only reach MCP servers it starts or
// connects to, so the same server is served on 127.0.0.1 over MCP's streamable HTTP, at a path with a random secret
// (other local programs cannot guess it). Stateless: each request gets a fresh server and transport from make(), so
// nothing is kept between calls. Codex is pointed at it with a config override on thread/start.
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

/** What make() returns: anything with the MCP server's connect / close (the SDK server's `.instance`). */
export type McpLike = { connect(t: unknown): Promise<void>; close(): Promise<void> };

export type Bridge = { url: string; close(): void };

/** Serve make()'s MCP server on a free localhost port; resolves with its URL (secret path included). */
export function serveMcp(make: () => McpLike): Promise<Bridge> {
  const path = `/mcp/${randomBytes(18).toString('hex')}`;
  const http = createServer((req: IncomingMessage, res: ServerResponse) => {
    if ((req.url ?? '').split('?')[0] !== path) {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== 'POST') {
      // Stateless: no server-sent stream to open, no session to end.
      res.writeHead(405, { Allow: 'POST' }).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', async () => {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        res.writeHead(400).end();
        return;
      }
      const server = make();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => {
        void transport.close().catch(() => {});
        void server.close().catch(() => {});
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
      } catch (e) {
        if (!res.headersSent) res.writeHead(500).end(String((e as Error)?.message ?? e));
      }
    });
  });
  // The app's long tools (consult_agent, wait_for_sessions, council) take minutes: no request timeout (Node's is 5 minutes).
  http.requestTimeout = 0;
  http.timeout = 0;
  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', () => {
      const addr = http.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ url: `http://127.0.0.1:${port}${path}`, close: () => http.close() });
    });
  });
}
