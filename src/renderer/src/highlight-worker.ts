// Web Worker for syntax colouring (highlight.ts): Shiki's tokenizer runs here, so colouring a big file or a long
// transcript's code blocks never blocks the window's main thread (it took up to 0.5 s of it when a big transcript
// mounted). One shared highlighter; grammars load on first use; JS regex engine, so no WASM.
import { createHighlighter, createJavaScriptRegexEngine, type BundledLanguage, type Highlighter } from 'shiki';

/** Nord's purple drawn as frost blue (ADR 0002: no purple). Comment grey and frost blue lifted to Lc 55 on the code well, white to --ink-0 (ADR 0045). */
const RECOLOR: Record<string, string> = { '#b48ead': '#8fafce', '#B48EAD': '#8FAFCE', '#81a1c1': '#8fafce', '#81A1C1': '#8FAFCE', '#616e88': '#a3aabb', '#616E88': '#A3AABB', '#eceff4': '#e2e2e6', '#ECEFF4': '#E2E2E6' };
let hl: Promise<Highlighter> | undefined;
const get = () => (hl ??= createHighlighter({ themes: ['nord'], langs: [], engine: createJavaScriptRegexEngine() }));

self.onmessage = async (e: MessageEvent<{ id: number; code: string; lang: string }>) => {
  const { id, code, lang } = e.data;
  try {
    const h = await get();
    if (!h.getLoadedLanguages().includes(lang)) await h.loadLanguage(lang as BundledLanguage);
    const toks = h.codeToTokensBase(code, { lang: lang as BundledLanguage, theme: 'nord', colorReplacements: RECOLOR });
    self.postMessage({ id, toks });
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
