// The chat's Request rack (ADR 0027): one HTTP request to a server on this machine, sent when the user presses Send.
// Checked again here, whatever the window sent: this machine only, redirects shown and not followed, 10 seconds, and
// no more of the answer than MAX_BODY.
import { isLocalUrl } from '../core/renderers';
import { HTTP_METHODS, type HttpAsk } from '../core/renderers';

export type HttpReply =
  | { status: number; statusText: string; ms: number; size: number; type: string; text: string; /** Only the first MAX_BODY came. */ cut?: boolean; /** Where a redirect points. */ location?: string }
  | { error: string };

export const MAX_BODY = 512 * 1024;
const TIMEOUT = 10_000;
/** Headers the connection sets itself. */
const OWN = /^(host|connection|content-length|transfer-encoding|keep-alive|upgrade|expect|te|trailer|proxy-.*)$/i;

export async function httpAsk(a: HttpAsk, timeout = TIMEOUT): Promise<HttpReply> {
  const method = String(a?.method);
  const url = String(a?.url);
  if (!HTTP_METHODS.includes(method)) return { error: `${method} is not a method it can send.` };
  if (!isLocalUrl(url)) return { error: 'Only http://localhost and http://127.0.0.1 can be asked from the chat.' };
  const headers = Object.fromEntries(Object.entries(a.headers ?? {}).filter(([k]) => !OWN.test(k)).map(([k, v]) => [k, String(v)]));
  const body = typeof a.body === 'string' && method !== 'GET' && method !== 'HEAD' ? a.body.slice(0, 1_000_000) : undefined;
  const t0 = performance.now();
  try {
    const r = await fetch(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
    const parts: Uint8Array[] = [];
    let size = 0;
    let cut = false;
    const reader = r.body?.getReader();
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value.subarray(0, MAX_BODY - size));
      size += value.length;
      if (size > MAX_BODY) {
        cut = true;
        void reader.cancel().catch(() => {});
        break;
      }
    }
    const type = r.headers.get('content-type')?.split(';')[0].trim() ?? '';
    const buf = Buffer.concat(parts);
    const text = buf.subarray(0, 8000).includes(0) ? '' : buf.toString('utf8');
    return { status: r.status, statusText: r.statusText, ms: Math.round(performance.now() - t0), size: Math.min(size, MAX_BODY), type, text, ...(cut ? { cut } : {}), location: r.headers.get('location') ?? undefined };
  } catch (e) {
    const x = e as Error & { cause?: { code?: string; message?: string } };
    if (x.name === 'TimeoutError') return { error: `No answer in ${Math.round(timeout / 1000)} seconds.` };
    return { error: x.cause?.code === 'ECONNREFUSED' ? 'Nothing is listening on that port.' : x.cause?.message || x.message };
  }
}
