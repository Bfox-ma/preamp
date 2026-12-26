import { APP_NAME } from '../../core/app';

/** Heading, then the sources (`sourceOf()`, core/commandsource.ts) under it. */
const GROUPS: [string, string[]][] = [
  ['Your skills', ['user']],
  ['Project skills', ['project']],
  ['Plugins', ['plugin']],
  ['Claude Code', ['shared']],
  ['Your organization', ['managed']],
  ['Workflows', ['workflow']],
  ['MCP', ['MCP']],
  ['Skills', ['skill', 'cli flag']],
  [APP_NAME, [APP_NAME]],
  ['Antigravity', ['Antigravity']],
  ['Built-in', ['built-in']],
];
const at = (source?: string) => {
  const i = GROUPS.findIndex(([, from]) => from.includes(source ?? ''));
  return i < 0 ? GROUPS.length : i;
};

type From = { source?: string };

export const byGroup = <T extends From>(list: T[]): T[] => [...list].sort((a, b) => at(a.source) - at(b.source));

/** Beside each row of a `byGroup()` list, the heading that opens there. */
export function groupHeads(list: From[]): (string | undefined)[] {
  // 'Skills' beside 'Your skills' would read as all of them.
  const named = list.some((c) => ['user', 'project', 'plugin', 'shared'].includes(c.source ?? ''));
  return list.map((c, i) => {
    const g = at(c.source);
    if (i && at(list[i - 1].source) === g) return undefined;
    const head = GROUPS[g]?.[0] ?? 'Other';
    return head === 'Skills' && named ? 'Other skills' : head;
  });
}

/** `/name ` before a draft, in place of a command already there. A path or an unknown slash word is the user's text, and stays. */
export function withCommand(draft: string, name: string, known: (word: string) => boolean): string {
  if (draft === '/') return `/${name} `;
  const m = /^\/(\S+)(\s?)/.exec(draft);
  return `/${name} ${m && known(m[1]) ? draft.slice(m[0].length) : draft}`;
}
