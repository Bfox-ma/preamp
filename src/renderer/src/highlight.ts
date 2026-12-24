// Syntax colouring with Shiki's Nord theme, the family of the user's terminal scheme (Arctic Slate), purple mapped
// to blue (ADR 0002: no purple). Shiki itself runs in a Web Worker (highlight-worker.ts) so tokenizing never blocks
// the window; this side keeps the language table and the results cache.
import type { ThemedToken } from 'shiki';
import { bundledLanguagesInfo } from 'shiki/langs';

export type { ThemedToken };

let worker: Worker | null | undefined;
let seq = 0;
const waits = new Map<number, { res: (t: ThemedToken[][] | null) => void }>();
/** Tokens from the worker, or null (plain) when it fails or is not available. */
function inWorker(code: string, lang: string): Promise<ThemedToken[][] | null> {
  if (worker === undefined) {
    try {
      worker = new Worker(new URL('./highlight-worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<{ id: number; toks?: ThemedToken[][]; error?: string }>) => {
        const w = waits.get(e.data.id);
        waits.delete(e.data.id);
        w?.res(e.data.toks ?? null);
      };
      worker.onerror = () => {
        for (const w of waits.values()) w.res(null);
        waits.clear();
      };
    } catch {
      worker = null;
    }
  }
  if (!worker) return Promise.resolve(null);
  const id = ++seq;
  const w = worker;
  return new Promise((res) => {
    waits.set(id, { res });
    w.postMessage({ id, code, lang });
  });
}

const EXT: Record<string, string> = {
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript',
  cjs: 'javascript', jsx: 'jsx', json: 'json', jsonc: 'jsonc', md: 'markdown', mdx: 'mdx', css: 'css',
  scss: 'scss', less: 'less', html: 'html', htm: 'html', py: 'python', ps1: 'powershell', psm1: 'powershell',
  psd1: 'powershell', sh: 'bash', bash: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'toml',
  sql: 'sql', go: 'go', rs: 'rust', cs: 'csharp', java: 'java', kt: 'kotlin', rb: 'ruby', php: 'php',
  xml: 'xml', svg: 'xml', csproj: 'xml', cmd: 'bat', bat: 'bat', c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp',
  vue: 'vue', svelte: 'svelte', ini: 'ini', env: 'dotenv', lua: 'lua', swift: 'swift', dart: 'dart',
  graphql: 'graphql', prisma: 'prisma', tf: 'hcl', r: 'r',
};
const NAMES: Record<string, string> = { dockerfile: 'docker', makefile: 'make', '.gitignore': 'gitignore', '.env': 'dotenv' };

const known = (id: string) => bundledLanguagesInfo.find((l) => l.id === id || l.aliases?.includes(id))?.id;

export function langForPath(path: string): string | undefined {
  const name = (path.split(/[\\/]/).pop() ?? '').toLowerCase();
  if (NAMES[name]) return NAMES[name];
  const ext = name.includes('.') ? name.split('.').pop()! : '';
  return EXT[ext] ?? known(ext);
}

/**
 * Results by language + code, least recently used first (Map order). A remounted transcript, a reopened file
 * and a finished reply's code blocks colour from here at once instead of asking the worker again.
 * Bounded by entries and by the characters of code held.
 */
const CACHE_MAX = 300;
const CACHE_CHARS = 5_000_000;
const cache = new Map<string, ThemedToken[][]>();
let cachedChars = 0;
const idOf = (lang: string | undefined) => (lang ? known(lang.toLowerCase()) : undefined);
const keyOf = (id: string, code: string) => `${id}\u0000${code}`;

/** The cached tokens for this code, if any (sync: a first render can colour at once); undefined on a miss. */
export function tokenizeCached(code: string, lang: string | undefined): ThemedToken[][] | null | undefined {
  const id = idOf(lang);
  if (!id) return null;
  const k = keyOf(id, code);
  const hit = cache.get(k);
  if (hit) {
    cache.delete(k);
    cache.set(k, hit);
  }
  return hit;
}

/** Lines of coloured tokens, or null when the language isn't known (render plain). */
export async function tokenize(code: string, lang: string | undefined): Promise<ThemedToken[][] | null> {
  const id = idOf(lang);
  if (!id) return null;
  const hit = tokenizeCached(code, id);
  if (hit) return hit;
  const toks = await inWorker(code, id);
  if (!toks) return null;
  const k = keyOf(id, code);
  if (!cache.has(k) && code.length < CACHE_CHARS / 10) {
    cache.set(k, toks);
    cachedChars += code.length;
    for (const [old] of cache) {
      if (cache.size <= CACHE_MAX && cachedChars <= CACHE_CHARS) break;
      cache.delete(old);
      cachedChars -= old.length - old.indexOf('\u0000') - 1;
    }
  }
  return toks;
}

/** fontStyle bit flags from Shiki: 1 italic, 2 bold, 4 underline. */
export function tokenStyle(t: ThemedToken): React.CSSProperties {
  const f = t.fontStyle ?? 0;
  return {
    color: t.color,
    fontStyle: f & 1 ? 'italic' : undefined,
    fontWeight: f & 2 ? 700 : undefined,
    textDecoration: f & 4 ? 'underline' : undefined,
  };
}
