/** The short project briefing a session starts with, sibling sessions, the map lines a prompt gets (docs/systems/projects.md). */
import { repoRootOf, engineOf, folderKey, type Lane, laneName, lanes, statusOf, summary } from './index';
import { engineLabel } from '../core/tools';
import { projectById } from './userprojects';
import { gitAt } from './ipc-files';
import { isAbsolute } from 'node:path';
import { knownFailures } from './agenttools';
import { mapLinesFor, readMapData } from './projecttools';
import { readSetup, setupBrief, standardsBrief } from './projectsetup';

// ---------------------------------------------------------------- the project briefing (docs/systems/projects.md)

/** Recent commits and uncommitted files per project, read in the background so the (synchronous) briefing can use them. */
export const facts = new Map<string, { commits: string[]; files: string[]; at: number }>();
export async function refreshFacts(root: string) {
  const k = folderKey(root);
  const was = facts.get(k);
  if (was && Date.now() - was.at < 20_000) return;
  facts.set(k, { commits: was?.commits ?? [], files: was?.files ?? [], at: Date.now() });
  const git = gitAt(root);
  const log = await git(['log', '-n', '6', '--pretty=format:%s%x1f%ct']).catch(() => '');
  const st = await git(['status', '--porcelain']).catch(() => '');
  facts.set(k, {
    commits: log.split('\n').filter(Boolean).map((x) => {
      const [subject, ct] = x.split('\x1f');
      return `${subject} (${agoShort(Number(ct) * 1000)})`;
    }),
    files: st.split('\n').filter((x) => x.trim()).map((x) => x.slice(3)),
    at: Date.now(),
  });
}
export const agoShort = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  return m < 60 ? `${m}m ago` : m < 48 * 60 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
};
/** The other sessions open in l's project: name, state, what it is doing, its claims, the files it edited. */
export function siblingsText(l: Lane, full = false): string {
  const root = repoRootOf(l);
  if (!root && !full) return '';
  const k = root ? folderKey(root) : '';
  const lines: string[] = [];
  for (const o of lanes) {
    if (o === l) continue;
    const r = repoRootOf(o);
    if (!r || !k || folderKey(r) !== k) continue;
    const s = o.session.state;
    const st = statusOf(o);
    const state = stateWord(st);
    const now = summary(o).now ?? '';
    // Only files in the project (relative), newest last: scratch files elsewhere are noise to a sibling.
    const base = (o.meta.root || root || '').toLowerCase();
    const files = s.touched
      .filter((p) => !isAbsolute(p) || p.toLowerCase().startsWith(base))
      .map((p) => (isAbsolute(p) ? p.slice(base.length + 1) : p).replace(/\\/g, '/'))
      .slice(-(full ? 12 : 5));
    const where = o.meta.worktree ? `worktree ${o.meta.worktree.branch}` : o.meta.branch ? `on ${o.meta.branch}` : '';
    const claimed = o.claims?.size ? [...o.claims].slice(0, 10) : [];
    lines.push(`- ${laneName(o)} [${o.id}] (${engineLabel(engineOf(o) ?? 'claude')}, ${state}${where ? `, ${where}` : ''})${now ? `: ${now}` : ''}${claimed.length ? `; claims ${claimed.join(', ')}` : ''}${files.length ? `; edited ${files.join(', ')}` : ''}`);
  }
  if (full) {
    // The sessions tool also names the rest, so work_with_session can reach any of them.
    const rest = lanes.filter((o) => o !== l && !(k && repoRootOf(o) && folderKey(repoRootOf(o)!) === k));
    if (rest.length) {
      lines.push('Elsewhere:');
      for (const o of rest.slice(0, 12)) {
        const proj = projectById(o.projectId)?.name;
        lines.push(`- ${laneName(o)} [${o.id}] (${engineLabel(engineOf(o) ?? 'claude')}, ${stateWord(statusOf(o))}${proj ? `, project ${proj}` : ''}; ${o.meta.cwd})`);
      }
    }
  }
  return lines.join('\n');
}
const stateWord = (st: string) => (st === 'waiting' ? 'waiting on the user' : st === 'working' ? 'working' : st === 'error' ? 'stopped with an error' : st === 'done' ? 'finished its turn' : 'idle');
/**
 * What a new session in a project is told, kept short (2026-12-21: it was up to 7,000 characters): the project's
 * check, known failures, and who else is working here. Recent commits, what
 * sessions did and the map overview are one tool call away (git log, recall, code_map), so they stay out. The
 * project's standards (15 short rules at most) come on top, so they never push the others out.
 */
export function projectBriefing(l: Lane, root: string): string {
  const sibs = siblingsText(l);
  const setup = readSetup(root);
  const parts = [
    `Other sessions may work in this project (${root}) in the same desktop app; this note is from the app.`,
    setupBrief(setup),
    knownFailures(root),
    sibs ? `Open in this project now:\n${sibs}\nDo not redo their work or edit their files (claim_files, ask_session).` : '',
  ].filter(Boolean);
  return parts.join('\n\n').slice(0, 2500 + standardsBrief(setup).length);
}
/** A prompt's matching map lines (each file once a session); none outside a project or without a map. */
export function mapContext(l: Lane, prompt: string): string | undefined {
  const root = repoRootOf(l);
  if (!root || prompt.startsWith('/')) return undefined;
  const got = readMapData(root);
  if (!got) return undefined;
  l.mapGiven ??= new Set();
  const r = mapLinesFor(got.data, prompt, l.mapGiven);
  if (!r) return undefined;
  for (const p of r.paths) l.mapGiven.add(p);
  return r.text;
}
