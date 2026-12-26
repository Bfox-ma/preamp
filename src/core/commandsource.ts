type Listed = { name: string; description?: string; builtin?: boolean; plugin?: string };

/**
 * Where a listed command comes from. SlashCommand only marks built-ins, but Claude Code's
 * formatDescriptionWithSource() appends the rest to the description: ' (user)', ' (project)',
 * ' (project, gitignored)', ' (managed)', ' (plugin)' or '(Plugin name) ...', ' (dynamic workflow)'. MCP prompts
 * are named mcp__server__prompt; plugin commands plugin:name; bundled skills carry no suffix. The Codex engine
 * writes ' (skill)' itself; Antigravity does not say which of its commands are skills.
 */
export function sourceOf(c: Listed, engine?: 'codex' | 'antigravity'): { source: string; blurb: string } {
  const name = c.name.replace(/^\//, '');
  const d = c.description ?? '';
  if (c.builtin) return { source: 'built-in', blurb: d };
  if (/^mcp__/.test(name) || /\(MCP\)/.test(name) || /\(MCP\)$/.test(d)) return { source: 'MCP', blurb: d.replace(/\s*\(MCP\)$/, '') };
  const tail = /\s\((user|project|project, gitignored|managed|cli flag|plugin|shared|skill|dynamic workflow)\)$/.exec(d);
  if (tail) {
    const word = tail[1] === 'dynamic workflow' ? 'workflow' : tail[1] === 'project, gitignored' ? 'project' : tail[1];
    return { source: word, blurb: d.slice(0, tail.index) };
  }
  const head = /^\(([^)]{1,40})\)\s+/.exec(d);
  if (head) return { source: 'plugin', blurb: d.slice(head[0].length) };
  if (c.plugin || name.includes(':')) return { source: 'plugin', blurb: d };
  return { source: engine === 'antigravity' ? 'Antigravity' : 'skill', blurb: d };
}

/** Only its own folder is sure to have it: not for another session's provisional list. */
export const folderOnly = (c: Listed) => ['project', 'MCP'].includes(sourceOf(c).source);
