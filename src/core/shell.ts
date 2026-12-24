/** The '!' shell's helpers: output tags and caps, an environment without credentials, killing a process tree. */
import { spawn, type ChildProcess } from 'node:child_process';

/** The CLI's wrappers for a '!' command and its output. */
export const BASH_TAG = (t: string, tag: string) => t.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1];
/** Most of a '!' command's output Claude gets (per stream), like the CLI's cap. */
export const SHELL_CONTEXT_CAP = 30_000;
// eslint-disable-next-line no-control-regex
export const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;
export const capText = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}\n... (${t.length - n} more characters cut)` : t);

/**
 * The '!' shell's environment: the account's extra env without its credentials. Shell output goes to Claude
 * with the next prompt and into the saved transcript, so a token must never be printable there.
 */
export const SECRET_ENV = /^(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_SESSION_ACCESS_TOKEN)$/i;
export function shellEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
  for (const k of Object.keys(extra ?? {})) if (SECRET_ENV.test(k)) delete env[k];
  delete env.CLAUDE_CODE_OAUTH_TOKEN;
  return env;
}

/** Stop a command and everything it started (a plain kill leaves PowerShell's children running on Windows). */
export function killTree(c: ChildProcess) {
  if (!c.pid) return void c.kill();
  try {
    spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => c.kill());
  } catch {
    c.kill();
  }
}
