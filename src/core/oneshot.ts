// A single tool-less question to Claude outside any session (the project page's "where you left off"): one turn,
// nothing saved, a small model. Answers the text, or an error line.
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { spawn } from 'node:child_process';
import { claudeExecutable } from './session.js';

export async function oneShot(cwd: string, prompt: string, opts: { model?: string; env?: Record<string, string>; signal?: AbortSignal } = {}): Promise<{ text?: string; error?: string; costUsd?: number }> {
  const abort = new AbortController();
  opts.signal?.addEventListener('abort', () => abort.abort());
  async function* input(): AsyncGenerator<SDKUserMessage> {
    yield { type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] }, parent_tool_use_id: null } as SDKUserMessage;
  }
  let text = '';
  let costUsd: number | undefined;
  try {
    const q = query({
      prompt: input(),
      options: {
        cwd,
        model: opts.model ?? 'haiku',
        persistSession: false,
        tools: [],
        maxTurns: 1,
        abortController: abort,
        settingSources: [],
        settings: { disableAllHooks: true },
        env: opts.env ? { ...process.env, ...opts.env } : undefined,
        pathToClaudeCodeExecutable: claudeExecutable(),
        spawnClaudeCodeProcess: (o) => spawn(o.command, o.args, { cwd: o.cwd, env: o.env, signal: o.signal, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }),
        canUseTool: async () => ({ behavior: 'deny', message: 'No tools here' }),
      },
    });
    for await (const m of q) {
      if (m.type === 'assistant' && m.parent_tool_use_id === null) {
        const t = m.message.content.map((b) => (b.type === 'text' ? b.text : '')).join('').trim();
        if (t) text = t;
      } else if (m.type === 'result') {
        costUsd = m.total_cost_usd;
        if (m.subtype === 'success' && m.result?.trim()) text = m.result.trim();
        break;
      }
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
  return text ? { text, costUsd } : { error: 'No answer' };
}
