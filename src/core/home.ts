// Pure rules of the start screen (src/renderer/src/Home.tsx, docs/systems/projects.md): no DOM, so tests/home.test.ts
// can check them.
import type { RaceEngine } from './orchestration';

type Windows = Record<string, { pct: number; resetsAt?: number }>;
const ENGINES: RaceEngine[] = ['claude', 'codex', 'antigravity'];

/**
 * The two agents the /race starter names: the signed-in ones with the most room left in their 5 hours, the emptiest
 * first. An agent with several accounts counts as its emptiest; a window past its reset is empty; one with no reading
 * goes last (so with no readings at all it is Claude and Codex). Undefined with fewer than two agents.
 */
export function pickRacePair(accounts: { id: string; kind?: 'codex' | 'antigravity' }[], limitsByAccount: Record<string, Windows | undefined>, now = Date.now()): [RaceEngine, RaceEngine] | undefined {
  const used = (id: string) => {
    const w = limitsByAccount[id]?.five_hour;
    return !w ? Infinity : w.resetsAt && w.resetsAt * 1000 <= now ? 0 : w.pct;
  };
  const by = (a: number, b: number) => (a === b ? 0 : a - b);
  const [a, b] = ENGINES.map((e) => ({ e, all: accounts.filter((x) => (x.kind ?? 'claude') === e) }))
    .filter((x) => x.all.length)
    .map((x) => ({ e: x.e, pct: Math.min(...x.all.map((y) => used(y.id))) }))
    .sort((x, y) => by(x.pct, y.pct));
  return a && b ? [a.e, b.e] : undefined;
}

/** Whose they are, in the order the starters show them: this project's, yours, then the ones shared with another agent. */
const OWN = ['project', 'user', 'shared'];
/** Your own skills and commands for the start screen (never built-ins, the app's own or a plugin's): pinned ones first. */
export function starterSkills<T extends { name: string; source?: string; builtin?: boolean; local?: boolean }>(commands: T[], pinned: string[] = [], max = 5): T[] {
  const rank = (c: T) => (pinned.includes(c.name) ? pinned.indexOf(c.name) - pinned.length : OWN.indexOf(c.source ?? ''));
  return commands
    .filter((c) => !c.builtin && !c.local && OWN.includes(c.source ?? ''))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, max);
}

/** A starter goes in front of what is already typed, in place of a command there (and a race's two names). */
export const withStarter = (draft: string, starter: string) =>
  starter + draft.replace(/^\/race(\s+(claude|codex|agy|antigravity))*(\s+|$)|^\/[\w:-]+(\s+|$)/i, '');
