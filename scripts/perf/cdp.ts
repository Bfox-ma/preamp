// Minimal Chrome DevTools Protocol client over Node's global WebSocket (Node 22+): no dependencies.
// Used by scripts/perf.ts for both the renderer (Chromium CDP) and the main process (Node inspector).

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; method: string };

export class Cdp {
  private ws: WebSocket;
  private id = 0;
  private pending = new Map<number, Pending>();
  private listeners = new Map<string, Set<(params: any) => void>>();
  readonly ready: Promise<void>;

  constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', () => resolve(), { once: true });
      this.ws.addEventListener('error', () => reject(new Error(`CDP connect failed: ${url}`)), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data as ArrayBuffer).toString('utf8'));
      if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}${msg.error.data ? ` (${msg.error.data})` : ''}`));
        else p.resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) ?? []) fn(msg.params);
      }
    });
    this.ws.addEventListener('close', () => {
      for (const p of this.pending.values()) p.reject(new Error(`CDP closed during ${p.method}`));
      this.pending.clear();
    });
  }

  send<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = 60_000): Promise<T> {
    const id = ++this.id;
    return new Promise<T>((resolve, reject) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (v) => {
          clearTimeout(t);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(t);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method: string, fn: (params: any) => void): () => void {
    let set = this.listeners.get(method);
    if (!set) this.listeners.set(method, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }

  /** Evaluate an expression and return its value (awaits promises). Throws on a page exception. */
  async eval<T = any>(expression: string, opts: { timeoutMs?: number; commandLineAPI?: boolean; /** no await / repl wrapping: works while paused */ sync?: boolean } = {}): Promise<T> {
    const r = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: !opts.sync, returnByValue: true, replMode: !opts.sync && /\bawait\b/.test(expression), includeCommandLineAPI: !!opts.commandLineAPI },
      opts.timeoutMs ?? 60_000,
    );
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error(`eval failed: ${d.exception?.description ?? d.text}`);
    }
    return r.result?.value as T;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

export async function getJson<T = any>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return (await r.json()) as T;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
