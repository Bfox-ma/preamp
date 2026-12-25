# src/renderer/src: the React UI (browser only)

- No Node or Electron APIs here. Everything goes through `window.quill` (`src/preload/index.ts`);
  types come from main/core with `import type` only.
- Main pushes state; the renderer renders it. Do not cache session data that main already
  pushes, with one bounded exception: `App` keeps the entries and state of the last `KEEP_RECENT`
  shown sessions (main sends those only changes) and keeps the last `KEEP_MOUNTED` panes mounted
  hidden, so switching back is instant (`docs/architecture.md`, The renderer side of the wire).
  Optimistic clicks (focus, close, resume) and the last answer of slow invoke reads live in
  `instant.ts`; route focus through `focusSession()`, never a bare `window.quill.focusLane()`.
- Every press shows in its own frame: set visual state before any `await window.quill.*`, and
  use `useTick()` from `instant.ts` for clocks, never a standalone `setInterval`.
- Keep re-renders local: memoised components get stable props (no inline lambdas or objects), and
  1 s clocks live in small leaf components, never in `Pane` or `Details`.
- CSS: this fork's look is `custom.css`, loaded last (`docs/custom-look.md`); change looks there. Upstream: every style is global in `src/renderer/src/styles.css`, except the Studio theme's shapes in `studio.css` (most scoped to `:root[data-theme="night"]`; newer ones such as `.st-pin-you`, `.acm-tag` and `.goal-tag` are not). A new literal border-radius of 4px or more goes through `var(--r<N>, <N>px)` so Studio can square it. Prefix new classes by feature
  (`agent-`, `cli-`, `fp-`, `cn-`); generic names have broken other screens. Use the colour
  tokens at the top; state colours only for state (ADR 0002).
- Key layers: dialog / waiting box (`.pcard`), then `Composer`, then the app-wide handler in
  `App`; handle a key at the lowest layer and stop it. `App` has no blanket guard
  (`docs/systems/composer-and-keys.md`).
- localStorage is for per-machine conveniences only (wrap, rail split, vim); wrap every access in
  try/catch.
- The chat's words and keys copy the CLI (ADR 0001); its look is ADR 0026 (the plate block at the end of `styles.css`). No emojis; user-visible name only from `APP_NAME`.
- Visible change? Also `bash scripts/shots.sh <dir> [view...]` and look at the PNGs.
