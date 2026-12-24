import { useSyncExternalStore } from 'react';
import { DEFAULT_WORDS, pickWord, wordPool, type Words } from '../../core/words';
import { seedHash, TURN_VERBS } from '../../core/tools';
// Claude Code's spinner verbs (2.1.325, the list near its spinner code), one picked per turn.
export const SPINNER_VERBS = ["Accomplishing","Actioning","Actualizing","Architecting","Baking","Beaming","Beboppin'","Befuddling","Billowing","Blanching","Bloviating","Boogieing","Boondoggling","Booping","Bootstrapping","Brewing","Bunning","Burrowing","Calculating","Caramelizing","Cascading","Catapulting","Cerebrating","Channeling","Choreographing","Churning","Clauding","Coalescing","Cogitating","Combobulating","Composing","Computing","Concocting","Considering","Contemplating","Cooking","Crafting","Creating","Crunching","Crystallizing","Cultivating","Deciphering","Deliberating","Determining","Dilly-dallying","Discombobulating","Doing","Doodling","Drizzling","Ebbing","Effecting","Elucidating","Embellishing","Enchanting","Envisioning","Fermenting","Fiddle-faddling","Finagling","Flambéing","Flibbertigibbeting","Flowing","Flummoxing","Fluttering","Forging","Forming","Frolicking","Frosting","Gallivanting","Galloping","Garnishing","Generating","Gesticulating","Germinating","Gitifying","Grooving","Gusting","Harmonizing","Hashing","Hatching","Herding","Honking","Hullaballooing","Hyperspacing","Ideating","Imagining","Improvising","Incubating","Inferring","Infusing","Ionizing","Jitterbugging","Julienning","Kerfuffling","Kneading","Leavening","Levitating","Lollygagging","Manifesting","Marinating","Meandering","Metamorphosing","Misting","Moonwalking","Moseying","Mulling","Mustering","Nebulizing","Nesting","Newspapering","Noodling","Nucleating","Onioning","Orbiting","Orchestrating","Osmosing","Perambulating","Percolating","Perusing","Philosophizing","Photosynthesizing","Polishing","Pollinating","Pondering","Pontificating","Pouncing","Precipitating","Prestidigitating","Processing","Proofing","Propagating","Puttering","Puzzling","Quantumizing","Razzle-dazzling","Razzmatazzing","Recombobulating","Reticulating","Roosting","Ruminating","Sautéing","Scampering","Schlepping","Scurrying","Seasoning","Shenaniganing","Shimmying","Simmering","Skedaddling","Sketching","Slithering","Smooshing","Sock-hopping","Spelunking","Spinning","Sprouting","Stewing","Sublimating","Swirling","Swooping","Symbioting","Synthesizing","Tempering","Thinking","Thundering","Tinkering","Tomfoolering","Topsy-turvying","Transfiguring","Transmogrifying","Transmuting","Twisting","Undulating","Unfurling","Unraveling","Vibing","Waddling","Wandering","Warping","Whatchamacalliting","Whirlpooling","Whirring","Whisking","Wibbling","Working","Wrangling","Zesting","Zigzagging"];

// ---- Settings > Words: your lists, mixed with or instead of Claude Code's (src/core/words.ts).

let words: Words = DEFAULT_WORDS;
const subs = new Set<() => void>();
const setWords = (w: Words) => {
  words = w;
  for (const f of subs) f();
};
void window.quill.getWords().then(setWords, () => {});
window.quill.onWords(setWords);

/** The current word lists; re-renders when Settings saves new ones. */
export function useWords(): Words {
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => words,
  );
}
/** The working line's verb for a turn (seed: the turn's start in seconds). */
export const spinnerWord = (w: Words, seed: number) => pickWord(wordPool(w.thinking, SPINNER_VERBS, w.thinkingFrom), seed) || SPINNER_VERBS[0];
/** The turn line's past-tense verb, from the line's uuid as the CLI hashes it. */
export const doneWord = (w: Words, seed?: string) => pickWord(wordPool(w.done, TURN_VERBS, w.doneFrom), seedHash(seed)) || 'Worked';
