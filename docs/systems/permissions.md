# Permissions

Permission, plan and question requests, answered the way Claude Code does (ADR 0007).

## How it works

1. The SDK calls `canUseTool`; `Session.startQuery()` routes it to `Session.askPermission()`.
   Every ask is shown: Claude Code only asks for what its own rules don't allow, such as a Read outside the
   working directories (title `Read file`, `Do you want to proceed?`, option 2 `Yes, allow reading from <dir>
   during this session`). `NO_ASK` / `ALWAYS_ASK` only feed live follow's guess at a terminal waiting on a y/n.
2. `askPermission()` works out which sub-agent asks (by tool-use id, else agent id), pushes a
   `perm` entry, and adds a `Pending` to the session's prompt queue. `State.pending` is the oldest;
   `State.waiting` counts the rest (parallel agents can ask at once).
3. Main adds detail for the box in `wire()`: `editHunks()` (the diff an Edit would make),
   `existingLines()` (Write over an existing file), `pendingConflict()` (another session edited the
   same file).
4. The renderer shows `PendingCard` in place of the prompt box. It dispatches to `ToolCard`
   (numbered `❯` menu: Yes / Yes, allow all edits or always-rule / No, and tell Claude...),
   `EnterPlanCard` (EnterPlanMode: 'Enter plan mode?', rows without numbers 'Yes, and switch to plan mode (...) for this session' / 'No, start implementing now'),
   `PlanCard` (the CLI's 'Ready to code?'; with no plan the short 'Exit plan mode?' Yes / No; a plan over 200,000 characters is withheld and only 'No, keep planning' is offered: 'Yes, and use auto mode' when plan mode came from auto (`State.prePlanMode`, kept by `noteMode()`), else 'Yes, auto-accept edits'; 'Yes, and switch to Bypass Permissions for this session' when the session may bypass; 'Yes, manually approve edits'; 'No, keep planning' as a text field, Shift+Tab approving with what is typed) or `QuestionCard`.
   What may answer (`useAnswerGuard()` in `instant.ts`, ADR 0047): `armed` once the request and the windows have stood still for 450 ms; a change of request, of a batch's requests or ticks or of a
   question's page starts that anew, one back to an earlier state too, and so does a dragged divider. A click counts only if its press began while armed for this same request and is not the second of a double-click. Keys (`useCardKeys()`): only with the focus, the same wait, no key repeat but the arrows', none while composing; arrows and Space (a tick) do not wait.
   A new control that answers goes through `guard.may(e)`.
5. The answer goes back as a `Decision` through `window.quill.respond(laneId, pendingId, d)`;
   the prompt id makes sure an answer can never land on a different request.

## Deny variants

| User action | Decision | Effect |
|---|---|---|
| No, with typed words | `deny`, `typed`, `message` = words | Claude reads the words and carries on; the call row shows them |
| No with nothing typed, or Esc | `deny`, `interrupt` | `REJECT_MESSAGE` is sent, the turn stops, other queued prompts are denied |
| Abort, interrupt or close | `deny`, no `user` | the call ends as interrupted; nothing printed |

"Always" applies Claude Code's own suggested rule updates (`suggestions`); "allow all edits" also
switches the session to accept-edits mode. A new session starts in `settingsMode()`: `permissions.defaultMode` from
the settings layers, else auto (the user's choice for this app; /config's 'Default permission mode' shows auto when
unset). Shift+Tab cycles `MODES` (default, accept edits, plan,
auto; bypass only if the session started in it) via `Session.cycleMode()`.

The app's own `show_code` tool only displays code, so `askPermission()` allows it without a box
([files-and-editor](files-and-editor.md)).

## Dialogs Claude Code asks the app to draw
The SDK's `onUserDialog` (request_user_dialog) and `onElicitation` go through the same queue
(`Session.askDialog()`, `askElicitation()`, `queueDialog()`): a `Pending` with `dialog: { kind, payload }` and tool
`dialog:<kind>`, answered with `Decision` `{ behavior: 'answer' }`. Only `DIALOG_KINDS` are declared
(`supportedDialogKinds`); an undeclared kind is never answered. Esc, an interrupt or closing the session settle a
dialog as cancelled (Claude Code applies its default).
- `auto_mode_outside_reads` (`OutsideReadsCard`): 'Read outside the working directories', the read, the explainer dim,
  'Allow this read outside the working directories?', options as sent (allow / block / ask_again / allow_once).
- `refusal_fallback_prompt` (`RefusalCard`): 'Session paused' in the warning colour, '<Model>'s safeguards flagged this
  message...', guidance dim, `Switch to <fallback>` / `Edit prompt and retry with <model>`. The CLI's per-category
  paragraphs are not copied.
- MCP elicitation (`ElicitationCard`): 'MCP server "<name>" requests your input', the message, a row per field (`*`
  required, `✔` set, `not set`; booleans toggle on Space, choices expand on Right), Accept / Decline; URL mode
  'MCP server "<name>" wants to open a URL', Open in browser, then Open again / I'm done, continue.

## Boxes the app raises itself
`Engine.hostAsk()` (every engine) queues a `Pending` the host asks about, not a tool the agent runs: the orchestration
box (tool `ORCH_ASK`, title "Orchestration", option 2 "Yes, allow orchestration in this session"; docs/systems/orchestration.md), and the
secrets box (tool `SECRET_ASK`, title "Use saved secrets", Yes or No only; docs/systems/secrets.md).

## Key symbols
- `src/core/session.ts`: `askPermission()`, `describeMcp()`, `mcpDescription()`, `askDialog()`, `askElicitation()`, `respond()`, `MODES`, `cycleMode()`, `syncPrompts()`
- `src/core/state.ts`: `DIALOG_KINDS`, `Pending`, `Decision`, `REJECT_MESSAGE`, `QUEUED_MAX`
- `src/core/follow.ts`: `NO_ASK`, `ALWAYS_ASK`
- `src/main/wire.ts`: `WirePending`
- `src/main/index.ts`: `wirePending()`, `askText()`
- `src/main/conflicts.ts`: `editHunks()`, `existingLines()`, `pendingConflict()`
- `src/renderer/src/Prompts.tsx`: `PendingCard`, `OutsideReadsCard`, `RefusalCard`, `ElicitationCard`, `ToolCard`, `McpAbout`, `PlanCard`, `EnterPlanCard`, `QuestionCard`, `TrustCard`, `useCardKeys()`, `denyWith()`, `alwaysLabel()`, `wording()`, `tooLarge()`, `ParamRows`, `MODE_LABEL`, `CliDiff`, `DlgHead`, `Why`, `Keys`, `Cap`, `Badge`, `riskOf()`, `BatchCard`, `shortAsk()`, `planShape()`

## Traps
- The box's keys act only inside the box (`useCardKeys()`, capture phase). `App` key branches do
  not skip `.pcard` events by default; a new one must check it. Do not add y/n handling elsewhere.
- The prompt's draft is kept while a box replaces it; the box's own `> ` answer line is separate.
- An empty "No" must interrupt; turning it into a plain deny makes Claude retry the same thing.
- Session cards in the rail can deny a waiting request (also with interrupt).
- Snapshot runs auto-deny every request (`snapshot()` in `src/main/index.ts`).

## Verify
- `bash scripts/shots.sh <dir> main` (the demo has a waiting Edit box).
- Real flow: run the app on a scratch folder in default mode and ask for an edit; check Yes,
  typed No (Claude continues with your words) and empty No / Esc (turn stops).

## Dialog system (2026-11-15; rulings round 2, C5)
Every box (tool asks, plan, enter-plan, questions, the three Claude Code dialogs, trust) uses one frame; the CLI's
words inside are unchanged (ADR 0001), only the look changed. The CSS is one block at the end of `styles.css`
(`/* dialog system */`, classes `dlg-*` plus `.cbox.dlg`), so the look reverts by removing that block and the
`dlg` classes; the batch box and the plan document are separate components (`BatchCard`, the `doc` branch of
`PlanCard`).
- This fork ([ADR 0040](../decisions/0040-calm-conversation.md)): a raised 16px-corner card, a mark in the needs-you colour before the title, the title in the primary ink, the
  option under the cursor in the action colour, the badge after the target (a yellow pill only when it warns). Order, words and keys below hold.
- Frame: 1px box, 2px top rule and title in the dialog colour (`--dlg`: mauve, plans #8FBCBB, questions grey,
  Session paused warning), 10px radius, 14/16 padding, 10px between sections. Order: header (`DlgHead`: badge ·
  title · target with the folder dim · `+N more requests waiting` · wait timer) → WHY line → content band (the old
  `.cbox-inner`, boxed, capped at about 12 lines and scrolling inside, plans 42vh) → the CLI question → option rows
  → key hints (`Keys`).
- Option rows (`Menu`, `Cap`): 30px, `❯` column, the number as a key cap (multi-select: a check box in its place;
  the CLI's unnumbered confirms have none), label, the CLI's trailing hint ('(esc)', '(shift+tab)') grey at the
  end. Focus = `❯` + #88C0D0 + a faint tint.
- Key hints: the CLI footer's own words with each key drawn as a cap ('[Esc] to cancel  [Tab] to amend').
- App extras, labelled in the UI (badge tooltip 'App extra: ...', a `WHY` tag, `APP EXTRA` on the batch):
  - Badges (`riskOf()`, drawn as a coral lamp and a silkscreen label since HiFi Round 5; the header sits on a
    machined rule; option numbers and key hints are keys): READ, EDIT, SHELL, NETWORK (WebFetch, WebSearch), MCP (tools and elicitations), QUESTION,
    PLAN, TOOL (anything else), BATCH. Label grey by default; the needs-you text colour only for asks that leave the machine or reach
    outside the project: NETWORK, MCP, `SHELL · LEAVES MACHINE` (git push / fetch / pull / clone, curl, wget,
    iwr / irm / Invoke-WebRequest, ssh / scp / rsync / sftp, package publish, gh) and `READ` / `EDIT · OUTSIDE
    PROJECT` (an absolute path outside the session root; the outside-reads dialog too). MCP is always yellow (the
    SDK gives no read-only flag).
  - WHY line: only on the yellow asks, one true sentence ('Pushes to a remote.', 'Sends a request to <host>.',
    'Sends this call to the <server> MCP server.', 'Reaches outside <folder>.'). `decisionReason` keeps its own CLI
    line.
  - Wait timer: 'waiting m:ss' in the needs-you colour from `Pending.since` (set when the ask is queued).
- Batch (`BatchCard`): when the front ask and at least one queued ask are tool asks (not a plan, question or
  dialog), they show as one box: a short row each (`shortAsk()`: 'Read StoreDrill.tsx', 'Search "x" in src/y',
  'Edit File.tsx +14 −3', 'Run npm run build', 'Fetch host', '<server> - <tool>'), badge, agent, wait, its own
  Yes / No, and 'diff' / 'details' opening the full detail under the row. Footer: 'Approve N' (the ticked safe rows:
  reads and edits inside the project; tooltip says so), 'One by one' (the standard box walks the queue until one ask
  is left; remembered per session in the renderer), 'Deny all'. Shell, network, MCP and outside-project rows have no
  tick and are never in Approve. Keys: A, O, D, ↑/↓ row, y / n answer the row, Space ticks, Enter opens the
  detail; Esc and Deny all are the CLI's Esc (deny with interrupt, which denies every queued ask). A row's No is a
  plain deny (`REJECT_MESSAGE`, no interrupt) so the other agents carry on. Each answer goes through
  `window.quill.respond(laneId, id, d)` with that ask's id. The wire carries the queue: `State.queued` (the asks
  behind `pending`, at most `QUEUED_MAX` = 8, set by `syncPrompts()`) becomes `WirePending.queued` on the front ask
  (`wirePending()`; conflict only for the front ask).
- Boxes name the session's own agent (`askOf()`, `Prompts.tsx`), never Claude on another one. An edit box on Codex or
  Antigravity offers accept edits (`box.suggestions`, `setMode`): taking it calls `setPermissionMode()`, and Antigravity gets
  `allow_once`, since the mode covers the rest. Its other boxes offer "don't ask again" only when agy sent `allow_always`.
- Antigravity's start mode is `acpInitialMode()`: bypass becomes auto, don't ask becomes default. A mode you or the
  settings chose is pushed to agy; agy's own is taken only when none was chosen. Changing a blank session's agent keeps its mode.
- Plans on every agent (`src/core/planreview.ts`): Codex and Antigravity have no ExitPlanMode, so in plan mode each
  message carries `PLAN_ASK` (stripped from what shows) and a turn that ends with a plan (`planOf()`: a Plan heading, or
  a long list of steps that does not end by asking) raises the same box through `hostAsk` (`reviewPlan()`). Approving
  switches the mode and sends 'The plan is approved. Implement it.' (with your edited plan, if you edited it); feedback
  goes back as the next message, still in plan mode; Esc just closes it. Sending anything else closes it too. Only the
  app's own sessions do this (`planReview`), not the Council's seats.
- Plan as a document (`PlanCard`, `planShape()`): a plan with more than 8 list steps opens as a document: 'Here is
  Claude's plan:', an outline of its headings (h1-h3, a lone top h1 is the title; click scrolls to it) beside the
  plan in prose type, and the frame (PLAN badge, 'Ready to code?', the CLI's options and 'No, keep planning' field,
  Ctrl+G footer, Plan saved!) pinned to the bottom of the transcript while you read (`position: sticky`). Shorter
  plans stay in the normal frame; 'Expand plan' / 'Collapse plan' in the header switches. Keys, Shift+Tab feedback,
  Ctrl+G, images and the 200,000-character limit are unchanged.
- Screenshot views: `ask-shell`, `ask-push`, `ask-fetch`, `ask-mcp`, `ask-batch`, `plan-doc` (seeded in main's demo).

## Dialogs, terminal parity (build 4, 2026-11-14)
- Frame (the box around it is now the dialog system above; colours and wording still hold): one rule on top in the theme's permission mauve #B48EAD with the title in the same colour
  (plans #8FBCBB, questions #848A94), no box; the cursor row in the suggestion colour #88C0D0. File tools put
  the relative path in a dim line under the title; a sub-agent's ask adds ` · from the X agent` to the title.
- Footer `Esc to cancel · Tab to amend`. Tab on Yes opens `Yes, <field>`: the call is allowed and your text
  follows as a steering message (`Decision.note`; the SDK's allow carries no message). Tab on No opens the
  deny-with-words field (same as option 3).
- Bash: the description (dim) above the command; a multi-line command gets a `│` gutter.
- Esc Esc on an empty prompt opens the message selector (`RewindPicker` in `Prompts.tsx`): your messages,
  newest last, `Restore the code and/or conversation to the point before…`; Enter goes on to the restore
  options (`RewindDialog`).
- Bash option 2 (`Yes, and don't ask again for <prefix> commands`): the prefix is editable while the cursor is
  on that row; Enter saves your edited rule (`Decision.rule` replaces the first suggested rule's content).
- Option 2 wording (`alwaysLabel()`, strings from claude.exe 2.1.325): edits `Yes, and switch to **accept edits
  (auto-approve file edits and common file commands)** for this session **(shift+tab)**`; another suggested mode
  `Yes, and switch to **<MODE_LABEL>** for this session`; rules `Yes, and don't ask again for **Tool(rule)**`
  (WebFetch: the bold host); directories `Yes, and always allow access to **dir** for this session`; a rule with no
  content `Yes, and don't ask again for <tool> commands in <root>`.
- Generic tools: title `Tool use`, body `Name(arg)`. MCP tools: `**<server> — <tool> Tool:**` + dim ` (MCP)`, then the
  arguments as `key: value` rows (`ParamRows`); the server name comes from the SDK's `mcpServer` (`Pending.mcpServer`).
  Under them the tool's own description (`Pending.description`, from `mcpServerStatus()` tools; `describeMcp()` asks
  the process when the tool is not known yet, blank lines dropped as the CLI does): italic `About the **<server> —
  <tool>** Tool:`, the text dim italic behind a dim left rule, cut to two lines with an ellipsis (`McpAbout`), and
  only when cut a dim `(ctrl+o to expand description)` / `(ctrl+o to collapse description)`. Ctrl+O toggles it
  while the box is up (the CLI binds its transcript key there); with nothing cut Ctrl+O is transcript mode as usual.
  The SDK's `description` option is not used: Claude Code builds it from the call (a command's description, the ask's
  reason), not from the tool's text.
- `Pending.decisionReason` (the SDK's `decisionReason`: a hook, safety check or working-directory reason) is a
  line above the question.
- An edit or write over 200,000 characters (`tooLarge()`): `Proposed edit is too large to show — cannot be
  reviewed, so approval is one-time only (deny unless expected).` (`Proposed content ...` for Write) in place of
  the diff, and no option 2.
- Questions: an answered option is green with ` ✔`; `Chat about this` sits under a grey rule and denies with the
  CLI's 'The user wants to clarify these questions...' message (answers so far listed); tabs fall back to `Q<n>`;
  the review lists only answered questions (`→ answer` in green); multi-select's last row is `Submit` on the
  last question, else `Next`.
- Plan footer: `ctrl+g to edit in <editor> · <plan file>` (only when the editor's name is 8 characters or
  fewer, as the CLI). Ctrl+G (also from the feedback field) opens the plan text in the external editor
  (`editInEditor`); on return the box shows the saved plan and a success `✔ Plan saved!` for 5 s, and approving
  sends it as `updatedInput: { ...input, plan }` (the CLI's `planEditedLocally`). Unlike the CLI the app edits a
  temp copy, not the plan file itself.
- Questions with option previews (single select, an option with `preview`): the CLI's side-by-side layout:
  options in a 30-column list (picked green with ` ✔`, cursor bold), the focused option's preview in a dim box
  (`No preview available`; past 20 lines `─── ✂ ─── N lines hidden`), `Notes:` under it (`press n to add notes`;
  `n` opens the field, placeholder `Add notes on this design…`, Enter picks the option, Esc leaves), then
  `Chat about this` under a rule (Down from the last option). Digits move the cursor. Footer `Enter to select ·
  ↑/↓ to navigate · n to add notes · [Tab to switch questions] · [ctrl+g to edit in <editor>] · Esc to cancel`.
  Answers carry `annotations[question] = { preview, notes }` as the CLI sends them (`PreviewBox`, `annotations`).
- `Type something.`: with the cursor on that row the footer adds `ctrl+g to edit in <editor>`; Ctrl+G there (or
  in the answer line) edits the answer in the external editor.
- Images in an answer (the plan's 'Tell Claude what to change', a question's `Type something.` and `Notes:`),
  as the CLI takes them (`useDialogImages()`, `ImageChips`): Alt+V pastes the clipboard's image, a pasted image
  file lands too; chips `[Image #N]` under the field with `(↓ to select)`; Down selects the last chip, ← / →
  move (`→ to next · ← to prev`), Backspace / Delete remove, Esc / Down / Up go back to the text; Backspace in an
  empty field removes the last image. They go with the answer (`Decision.images`): the plan's No (images alone
  send '(See attached image)'), its Shift+Tab approval, the questions' Submit and 'Chat about this'. The CLI puts
  them beside the tool result (contentBlocks); the SDK's permission answer is text only, so
  `Session.answerImages()` sends them at once as a message at priority 'next', which Claude Code delivers at
  Claude's next step with that result.
