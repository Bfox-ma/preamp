// Claude Code's skills and custom commands on every agent (docs/systems/commands.md, Shared playbooks): a SKILL.md or a
// .claude/commands/*.md is text with a little frontmatter, so on Codex and Antigravity the app expands it itself and
// sends the result. Pure: src/main/playbooks.ts reads the files. A command's !`shell` lines are not run here; the agent
// reads them as written.

export type Playbook = {
  name: string;
  description: string;
  argumentHint: string;
  body: string;
  /** A skill's folder, for the files its text points at. */
  dir?: string;
};

/** The frontmatter keys as plain strings (quotes off, folded and literal blocks joined) and the text after it. */
export function frontmatter(text: string): { keys: Record<string, string>; body: string } {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(t);
  if (!m) return { keys: {}, body: t.trim() };
  const keys: Record<string, string> = {};
  let at: string | undefined;
  for (const line of m[1].split('\n')) {
    const k = /^([A-Za-z][\w-]*):(?:\s+(.*)|\s*)$/.exec(line);
    if (k) {
      at = k[1].toLowerCase();
      const v = (k[2] ?? '').trim();
      keys[at] = /^[>|][+-]?$/.test(v) ? '' : v.replace(/^(["'])([\s\S]*)\1$/, '$2');
    } else if (at && /^\s+\S/.test(line)) keys[at] = `${keys[at]} ${line.trim()}`.trim();
  }
  return { keys, body: t.slice(m[0].length).trim() };
}

/** A file as a playbook; undefined when it is empty or not for people to call. */
export function parsePlaybook(name: string, text: string, dir?: string): Playbook | undefined {
  const { keys, body } = frontmatter(text);
  if (!body || keys['user-invocable'] === 'false') return undefined;
  const own = keys.name?.trim();
  return {
    name: own && /^[\w.-]+$/.test(own) ? own : name,
    description: keys.description || body.split('\n')[0].replace(/^#+\s*/, '').slice(0, 200),
    argumentHint: keys['argument-hint'] ?? '',
    body,
    dir,
  };
}

/** What goes to the agent: $ARGUMENTS and $1..$9 filled in; arguments the text has no place for follow it. */
export function expandPlaybook(p: Playbook, args: string): string {
  const a = args.trim();
  const words = [...a.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
  let used = false;
  const body = p.body.replace(/\$ARGUMENTS\b|\$([1-9])(?!\d)/g, (_, n?: string) => {
    used = true;
    return n ? words[+n - 1] ?? '' : a;
  });
  return [p.dir ? `Base directory for this skill: ${p.dir}\n` : '', body, a && !used ? `\nARGUMENTS: ${a}` : ''].filter(Boolean).join('\n');
}

/** A shared playbook whose name the agent already uses is called with this in front. */
const PREFIX = 'claude:';
const bare = (n: string) => n.replace(/^\//, '').toLowerCase();

/** The / menu's rows for the shared ones, beside the agent's own commands: marked (shared), renamed on a clash. */
export function sharedCommands(native: { name: string }[], list: Playbook[]): { name: string; description: string; argumentHint: string }[] {
  const taken = new Set(native.map((c) => bare(c.name)));
  return list.map((p) => ({ name: taken.has(bare(p.name)) ? `${PREFIX}${p.name}` : p.name, description: `${p.description} (shared)`, argumentHint: p.argumentHint }));
}

/** '/name args' naming a shared playbook, expanded; undefined when it is the agent's own command or nothing known. */
export function sharedPrompt(text: string, native: { name: string }[], list: Playbook[]): string | undefined {
  const m = /^\/([\w:.-]+)\s*([\s\S]*)$/.exec(text.trim());
  if (!m) return undefined;
  const name = m[1].toLowerCase();
  if (native.some((c) => bare(c.name) === name)) return undefined;
  const want = name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name;
  const p = list.find((x) => bare(x.name) === want);
  return p && `<playbook>\n${text.trim().split('\n')[0]}\n---\n${expandPlaybook(p, m[2])}\n</playbook>`;
}
/** A saved message with the expanded text put back to the command as typed (a resumed conversation). */
export const shownCall = (t: string) => t.replace(/<playbook>\n(.*)\n---\n[\s\S]*?\n<\/playbook>/, (_, call: string) => call);
