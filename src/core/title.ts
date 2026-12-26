import { cleanPrompt } from './lines.js';

export const tidyTitle = (t?: string): string | undefined => t?.replace(/\s+/g, ' ').trim() || undefined;

/** state.title is yours or your hook's on Claude only; other engines generate theirs. inherited: from the conversation this one continues. */
export const customTitleFor = (engine: string | undefined, stateTitle?: string, inherited?: string): string | undefined =>
  (engine ? undefined : tidyTitle(stateTitle)) ?? inherited;

/** Whether the engine is still in the conversation it was in at the call. */
export function sameConversation(s: { readonly resets: number; state: { sessionId?: string } }): () => boolean {
  const { resets } = s;
  const { sessionId } = s.state; // not the state object: Codex and Antigravity replace it on every emit
  return () => s.resets === resets && s.state.sessionId === sessionId;
}

/** A generated name, or undefined once wanted() fails: checked on a fresh title read, before asking and again before use. */
export async function askName(read: () => Promise<void>, wanted: () => boolean, ask: () => Promise<string>): Promise<string | undefined> {
  await read();
  if (!wanted()) return undefined;
  const name = await ask();
  await read();
  return wanted() ? name : undefined;
}

type NameParts = {
  rename?: string | null;
  customTitle?: string | null;
  autoName?: string | null;
  storedTitle?: string | null;
  firstPrompt?: string | null;
};

export function pickName({ rename, customTitle, autoName, storedTitle, firstPrompt }: NameParts): string {
  if (rename?.trim()) return rename;
  if (customTitle?.trim()) return customTitle;
  // Saved auto names can predate the harness-tag cleaning in refineName().
  const auto = cleanPrompt(autoName ?? '');
  if (auto) return auto;
  if (storedTitle?.trim()) return storedTitle;
  return cleanPrompt(firstPrompt ?? '').replace(/\s+/g, ' ').slice(0, 40) || 'New session';
}

// RGI_Emoji needs the v flag; tsc rejects a v literal below target ES2024.
const EMOJI = new RegExp('^\\p{RGI_Emoji}$', 'v');
const graphemes = new Intl.Segmenter();

export function splitSwatch(title: string): { swatch: string; text: string } {
  const it = graphemes.segment(title)[Symbol.iterator]();
  const swatch: string = it.next().value?.segment ?? '';
  if (!EMOJI.test(swatch) || EMOJI.test(it.next().value?.segment ?? '')) return { swatch: '', text: title };
  return { swatch, text: title.slice(swatch.length).replace(/^ +/, '') };
}
