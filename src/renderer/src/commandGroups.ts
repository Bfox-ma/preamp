import { APP_NAME } from '../../core/app';

/**
 * The '/' sheet's groups: heading, then the sources (`sourceOf()`, Commands.tsx) under it. Skills come first, what every
 * session has comes last.
 */
const GROUPS: [string, string[]][] = [
  ['Your skills', ['user']],
  ['Project skills', ['project']],
  ['Plugins', ['plugin']],
  ['Skills', ['skill', 'cli flag']],
  ['Shared from Claude Code', ['shared']],
  ['From your organization', ['managed']],
  ['Workflows', ['workflow']],
  ['MCP', ['MCP']],
  [APP_NAME, [APP_NAME]],
  ['Antigravity', ['Antigravity']],
  ['Built-in', ['built-in']],
];
const at = (source?: string) => {
  const i = GROUPS.findIndex(([, from]) => from.includes(source ?? ''));
  return i < 0 ? GROUPS.length : i;
};

type From = { source?: string };

/** In group order; the order inside a group is the one given. */
export const byGroup = <T extends From>(list: T[]): T[] => [...list].sort((a, b) => at(a.source) - at(b.source));

/** Beside each row of a `byGroup()` list, the heading that opens there. */
export function groupHeads(list: From[]): (string | undefined)[] {
  // 'Skills' under 'Your skills' would read as all of them.
  const named = list.some((c) => ['user', 'project', 'plugin'].includes(c.source ?? ''));
  return list.map((c, i) => {
    const g = at(c.source);
    if (i && at(list[i - 1].source) === g) return undefined;
    const head = GROUPS[g]?.[0] ?? 'Other';
    return head === 'Skills' && named ? 'Other skills' : head;
  });
}
