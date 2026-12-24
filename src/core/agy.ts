// Antigravity CLI (`agy`, Google): where it is installed and its plan limits (`agy usage`). Sessions talk to it
// over ACP (`agy acp`, src/core/acpEngine.ts). It signs in with its own login (`agy login`); nothing here sees a
// token. Findings: docs/antigravity-plan.md.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

export const AGY_MISSING = 'The Antigravity CLI (agy) is not installed. Install it (winget install Google.AntigravityCLI), then sign in.';

/** agy.exe: QUILL_AGY, else PATH, else winget's package folder (winget does not always link it onto PATH). */
export function findAgy(): { file: string; shell: boolean } | undefined {
  const own = process.env.QUILL_AGY;
  if (own && isAbsolute(own) && existsSync(own)) return { file: own, shell: false };
  const name = process.platform === 'win32' ? 'agy.exe' : 'agy';
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir && isAbsolute(dir) && existsSync(join(dir, name))) return { file: join(dir, name), shell: false };
  }
  const pkgs = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages') : '';
  try {
    for (const d of readdirSync(pkgs)) {
      if (!d.startsWith('Google.AntigravityCLI')) continue;
      const file = join(pkgs, d, name);
      if (existsSync(file)) return { file, shell: false };
    }
  } catch {
    /* no winget folder */
  }
  return undefined;
}

export type AgyWindows = Record<string, { pct: number; resetsAt?: number }>;

/**
 * `agy usage` as the app's windows (percent used): the busier of its two model groups (Gemini; Claude and GPT) for
 * each of five_hour and seven_day. Undefined when agy is missing, signed out, or did not answer within 20 s (signed
 * out, it waits for a sign-in instead of failing). stdin is closed: with a console it would wait on it.
 */
export function agyUsage(): Promise<AgyWindows | undefined> {
  const exe = findAgy();
  if (!exe) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const child = execFile(exe.file, ['usage'], { windowsHide: true, timeout: 20_000, killSignal: 'SIGKILL' }, (_err, stdout) => {
      // It exits 1 at times even after printing the table: the table is what counts.
      const out: AgyWindows = {};
      for (const line of String(stdout ?? '').split(/\r?\n/)) {
        const [, what, pct, reset] = line.split('\t');
        const m = pct?.match(/^(\d+(?:\.\d+)?)%$/);
        if (!what || !m) continue;
        const key = /five hour/i.test(what) ? 'five_hour' : /weekly/i.test(what) ? 'seven_day' : undefined;
        if (!key) continue;
        const used = Math.max(0, Math.min(100, 100 - Number(m[1])));
        const at = reset?.trim() ? Math.floor(Date.parse(reset.trim()) / 1000) : undefined;
        if (!out[key] || used > out[key].pct) out[key] = { pct: used, ...(at && Number.isFinite(at) ? { resetsAt: at } : {}) };
      }
      resolve(Object.keys(out).length ? out : undefined);
    });
    child.stdin?.end();
  });
}
