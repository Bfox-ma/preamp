// Named secrets (ADR 0036, docs/systems/secrets.md), the pure part: which names and values can be saved, and keeping
// values out of anything a session prints. src/main/secrets.ts stores them and hands them out.

/** The tool name on the box that asks (hostAsk). */
export const SECRET_ASK = 'Secrets';

/** Names that would change how programs start or sign in, or that the app sets itself. */
const RESERVED = /^(PATH|PATHEXT|COMSPEC|SYSTEMROOT|WINDIR|TEMP|TMP|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PORT|BROWSER|SHELL|PSMODULEPATH|NODE_OPTIONS|NODE_PATH|ELECTRON_.*|PYTHONPATH|PYTHONSTARTUP|PYTHONHOME|GIT_.*|LD_.*|DYLD_.*|QUILL_.*|CLAUDE_.*|ANTHROPIC_.*)$/i;
export const MIN_VALUE = 6;
const MAX_VALUE = 16_000;

/** Why this name can't be used; undefined when it can. */
export function badName(name: string): string | undefined {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name)) return 'A name is letters, digits and _ (like DATABASE_URL), and does not start with a digit.';
  return RESERVED.test(name) ? `${name} is used by Windows, the agents or the app, so it can't be a secret.` : undefined;
}
/** Why this value can't be saved. A very short one would be hidden everywhere it happens to appear, so it is refused. */
export function badValue(value: string): string | undefined {
  if (value.trim().length < MIN_VALUE) return `A value has at least ${MIN_VALUE} characters: a shorter one can't be kept out of what commands print.`;
  if (value.length > MAX_VALUE) return 'That value is too long.';
  return value.includes('\0') ? 'That value has a character an environment variable cannot hold.' : undefined;
}

/** The names of a request, each once (Windows' environment ignores case), or what is wrong with it. */
export function askedNames(names: string[], saved: string[]): { names: string[] } | { error: string } {
  const out: string[] = [];
  const missing: string[] = [];
  for (const raw of names) {
    const n = raw.trim();
    if (!n) continue;
    const hit = saved.find((s) => s.toUpperCase() === n.toUpperCase());
    const to = hit ? out : missing;
    if (!to.includes(hit ?? n)) to.push(hit ?? n);
  }
  if (missing.length) return { error: `Not saved: ${missing.join(', ')}. Ask the user to add ${missing.length === 1 ? 'it' : 'them'} in Settings > Accounts > Secrets; never ask for a value in the chat.` };
  if (!out.length) return { error: 'names is required: the variables you need, like ["DATABASE_URL"].' };
  return out.length > 10 ? { error: 'Ask for at most 10 at a time.' } : { names: out };
}

const esc = (c: string) => c.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&');
/** Every text that gives a value away: itself, its long lines (a key file), a URL's password. Longest first. */
function tellsOf(env: Record<string, string>): { name: string; text: string }[] {
  const out: { name: string; text: string }[] = [];
  const add = (name: string, text: string) => text.length >= MIN_VALUE && !out.some((x) => x.text === text) && out.push({ name, text });
  for (const [name, value] of Object.entries(env)) {
    add(name, value);
    add(name, value.trim());
    for (const l of value.split(/\r?\n/)) if (l.trim().length >= 12) add(name, l.trim());
    try {
      const pw = new URL(value.trim()).password;
      add(name, pw);
      add(name, decodeURIComponent(pw));
    } catch {
      /* not a URL */
    }
  }
  return out.sort((a, b) => b.text.length - a.text.length);
}

/** Longest value matched character by character; past this the pattern itself gets slow. */
const REGEX_MAX = 512;
const flat = (s: string) => s.replace(/\r?\n */g, '');
/** A long or many-line value, found by plain search in the text without its line breaks (which PowerShell adds). */
function hideLong(text: string, value: string, as: string): string {
  const all = flat(text);
  let at = all.indexOf(value);
  if (at < 0) return text;
  // Where each character of the flat text sits in the real one.
  const pos: number[] = [];
  let i = 0;
  for (const m of text.matchAll(/\r?\n */g)) {
    for (; i < m.index; i++) pos.push(i);
    i += m[0].length;
  }
  for (; i < text.length; i++) pos.push(i);
  let out = '';
  let from = 0;
  for (; at >= 0; at = all.indexOf(value, at + value.length)) {
    out += text.slice(from, pos[at]) + as;
    from = pos[at + value.length - 1] + 1;
  }
  return out + text.slice(from);
}

/** Replaces the values in a text with [NAME hidden]. PowerShell breaks long error lines anywhere, so a value is found
 *  across a line break too. */
export function hider(env: Record<string, string>): (text: string) => string {
  const tells = tellsOf(env).map(({ name, text: v }) => {
    const as = `[${name} hidden]`;
    if (v.length > REGEX_MAX || v.includes('\n')) {
      const value = flat(v);
      return (t: string) => hideLong(t, value, as);
    }
    const re = new RegExp([...v].map(esc).join('(?:\\r?\\n[ ]*)?'), 'g');
    return (t: string) => t.replace(re, as);
  });
  return (text) => tells.reduce((t, hide) => hide(t), text);
}

/** hider() for output that arrives in pieces: an end that could be the start of a value waits for the next piece. */
export function streamHider(env: Record<string, string>, emit: (text: string) => void): { push(text: string): void; end(): void } {
  const hide = hider(env);
  const tells = tellsOf(env).map((x) => x.text);
  let held = '';
  return {
    push(text) {
      const all = held + text;
      let keep = 0;
      for (const t of tells)
        for (let n = Math.min(t.length - 1, all.length); n > keep; n--)
          if (t.startsWith(all.slice(-n))) {
            keep = n;
            break;
          }
      let cut = all.length - keep;
      // Never cut through a whole value (one can end the way it starts): it waits, and is hidden in one piece.
      for (let moved = true; moved; ) {
        moved = false;
        for (const t of tells) {
          const at = all.lastIndexOf(t, cut - 1);
          if (at >= 0 && at < cut && at + t.length > cut) (cut = at), (moved = true);
        }
      }
      held = all.slice(cut);
      if (cut) emit(hide(all.slice(0, cut)));
    },
    end() {
      if (held) emit(hide(held));
      held = '';
    },
  };
}
