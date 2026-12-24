// The user's Claude Code status line (settings.json statusLine.command), run per session like the CLI runs it:
// the command gets the status JSON on stdin and prints lines (ANSI colours allowed) shown under the prompt.
import { execOff } from './exec';
import { readFileSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

type StatusInput = {
  sessionId?: string;
  transcriptPath?: string;
  cwd: string;
  model?: string;
  modelName?: string;
  version?: string;
  mode?: string;
  ctxPct?: number;
  ctxMax?: number;
  costUsd?: number;
  limits: Record<string, { pct: number; resetsAt?: number }>;
};

/**
 * The statusLine command from the user's settings. An edit applies without a restart: settings.json is
 * re-parsed only when its mtime or size changed, and that is checked at most every 2 s, async, so a stream
 * delta never waits on the disk (the call right after an edit can still see the old command).
 */
let cmdCache: { file: string; checkedAt: number; key: string; cmd: string | undefined; checking: boolean } | undefined;
export function statusCommand(claudeHome: string): string | undefined {
  const file = join(claudeHome, 'settings.json');
  if (!cmdCache || cmdCache.file !== file) {
    // First call: read once, synchronously, so the first status line doesn't wait a round.
    cmdCache = { file, checkedAt: Date.now(), key: '', cmd: undefined, checking: false };
    try {
      const st = statSync(file);
      cmdCache.key = `${st.mtimeMs}|${st.size}`;
      cmdCache.cmd = parseCommand(readFileSync(file, 'utf8'));
    } catch {
      /* no settings */
    }
    return cmdCache.cmd;
  }
  const c = cmdCache;
  if (!c.checking && Date.now() - c.checkedAt >= 2000) {
    c.checking = true;
    c.checkedAt = Date.now();
    void stat(file)
      .then(async (st) => {
        const key = `${st.mtimeMs}|${st.size}`;
        if (key === c.key) return;
        c.cmd = parseCommand(await readFile(file, 'utf8'));
        c.key = key;
      })
      .catch(() => {
        c.cmd = undefined;
        c.key = '';
      })
      .finally(() => (c.checking = false));
  }
  return c.cmd;
}
function parseCommand(text: string): string | undefined {
  try {
    const s = JSON.parse(text) as { statusLine?: { type?: string; command?: string } };
    return s.statusLine?.type === 'command' && s.statusLine.command?.trim() ? s.statusLine.command : undefined;
  } catch {
    return undefined;
  }
}

/** The JSON Claude Code passes a status line command (the fields scripts use). */
function payload(i: StatusInput): string {
  const lim = (k: string) => (i.limits[k] ? { used_percentage: i.limits[k].pct, resets_at: i.limits[k].resetsAt } : undefined);
  return JSON.stringify({
    hook_event_name: 'Status',
    session_id: i.sessionId,
    transcript_path: i.transcriptPath,
    cwd: i.cwd,
    model: { id: i.model, display_name: i.modelName ?? i.model },
    workspace: { current_dir: i.cwd, project_dir: i.cwd },
    version: i.version,
    output_style: { name: 'default' },
    permission_mode: i.mode,
    cost: { total_cost_usd: i.costUsd ?? 0 },
    context_window: i.ctxPct !== undefined ? { used_percentage: i.ctxPct, context_window_size: i.ctxMax } : undefined,
    rate_limits: { five_hour: lim('five_hour'), seven_day: lim('seven_day') },
  });
}

/** Run the command once (3s cap), started off the main thread (exec.ts). Resolves to its output without the trailing
 *  newline, or undefined on failure. */
export function runStatusLine(command: string, input: StatusInput): Promise<string | undefined> {
  return execOff(command, [], { shell: true, cwd: input.cwd, input: payload(input), timeout: 3000, maxBuffer: 8000 }).then(
    (out) => (out.trim() ? out.replace(/\r/g, '').replace(/\n+$/, '').slice(0, 4000) : undefined),
    () => undefined,
  );
}
