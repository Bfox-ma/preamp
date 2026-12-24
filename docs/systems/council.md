# The Council

Go > Council. Claude, Codex and Antigravity deliberate on one question about the code in a folder, read-only, and
write a verdict you can carry on with. Built 2026-12-18 from the user's brief and mockup.

## How a debate runs

- **Setup (the start screen, 2026-12-21):** it reads like a new session. On top the chamber: the seats on an arc
  (`Setup` in `Council.tsx`), each showing its agent, account and 5h use; click one for the accounts menu to change its
  account, the cross removes it, + Seat adds one ("(again)" when that account already sits). In the middle a quiet
  prompt to ask; at the foot the room's own prompt dock: the question goes in the prompt box and Enter (or Convene)
  starts it, the strip shows the folder (click to change) and the seat count. Rounds (1-5, default 3), Advance
  (`CouncilPace`: Auto, Round, Turn) and Tone (`CouncilTone`: Floor, Straight) sit in Details, where they stay during
  the debate (one draft store, `useDraft()`, shared by the screen and `CouncilDetails`). 2 to 6 seats (MAX_SEATS), and the same agent or
  account may sit twice. A new council starts with the table you last started (`council.json` in userData, seats
  still signed in); before there is one, the Claude account with the most of its 5 hours left plus Codex and
  Antigravity when signed in (`defaultTable()`). The Claude Code login ('default') never sits by default while a
  saved Claude account exists, not even from the remembered table, and an unknown 5-hour reading counts as half used. `seatNames()` names them: the agent, with the account when that agent sits more than once
  ('Claude (Work)'), and a number when one account sits twice ('Codex 2'). Seats on the same agent are told to think
  for themselves.
- **Pacing and tone live:** `councilPace` and `councilTone` switch pacing (`auto`, `round`, `turn`) and tone (`floor`,
  `straight`) mid-debate. In `round` mode the room pauses after openings and after each round; in `turn` mode it pauses
  after every seat's turn so you can interject and click Continue or Next turn. Floor debate (`floor`) adds sharp
  parliamentary / primary-stage pushback only on genuine disagreements while keeping agreement plain and forbidding any
  rhetoric from affecting technical judgment, takeaways, or the verdict.
- **Round 1 is blind and in parallel** (`openingPrompt()`): nobody anchors on whoever finished first.
- **Rounds 2+ go turn by turn** (`turnPrompt()`), the order rotating each round (`speakingOrder()`). Each seat hears
  what was said since it last spoke, plus your interjections, and is asked to check claims in the code, challenge,
  refine or concede.
- **After each turn the others may answer it** (`CouncilRoom.react`, `reactionPrompt()`), all at once: a `REACT:` line
  (AGREE, OBJECT, ADD or PASS) and at most two blunt sentences to the speaker, no tool calls ("Codex, that misses the
  crash case"). `parseReaction()` reads it (a bare reply is an ADD, an empty one a PASS). The answers sit on the turn
  (`CouncilTurn.reactions`), every later prompt carries them (the speaker hears "Answers to your last turn"), and the
  verdict and the hand-off transcript include them. No answers once every seat agrees. Round 1 has none: it is blind.
- **It stops** when every seat's latest turn says `AGREED: yes` (`allAgree()`), at the round cap, or when you ask for
  the verdict (the turn running finishes first). One seat writes the verdict (`verdictPrompt()`): Claude when seated,
  else the first seat.
- **Keep talking after the verdict:** the seats stay warm when `status === 'done'`. Sending a message in the moderator
  bar (`interject()`) starts a live follow-up round in the same thread (putting any seat named at the start of the
  message first); once it finishes you can keep going back and forth or click Update verdict (`askVerdict()`) to write a
  revised verdict.
- **Replies** start with `STANCE`, `HEADLINE`, `TO`, `AGREED` lines, then prose, then `TAKEAWAYS`. `parseTurn()`
  tolerates markdown and falls back to plain prose (the headline is the first sentence) when a seat ignores the format;
  `parseVerdict()` does the same for `VERDICT` and `DISSENT`.

## The seats

Each seat is a real engine (`Session`, `CodexEngine`, `AcpEngine`) kept for the whole debate, so its prompt cache stays
warm and its tool calls are the trace. They run in plan mode and the room answers every permission box itself
(`CouncilRoom.guard`): reads and read-only shell lines (`readOnlyCommand()` from `src/core/opinion.ts`) go ahead,
anything else is refused, and `AskUserQuestion` / `ExitPlanMode` are declined with a note to answer in prose.

The engines live in `src/main/council.ts`, never in `lanes[]` (no session shows in the rail), one debate at a time;
`closeCouncil()` stops and disposes them when you end it, start another, or quit. Each Claude seat runs on its own
account's token; the verdict's Start a session on a seat opens on that seat's account.

## The screen

`src/renderer/src/Council.tsx` owns both the center stage (`CouncilView`) and Preamp's right-hand Details pane (`CouncilDetails`, swapped into the Details column by `App.tsx` like `ProjectDetails`), sharing one live IPC store (`useCouncilStore()`).
The center stage has a back-to-sessions button, a framed collapsible Topic card, a state-tinted Debate State bar with a visual phase track (`Openings` → `Round 2` ... → `Verdict` / `Follow-up`), seat tiles (click to jump; only the one talking gets its account's colour bar), and the full-width reading-order thread with coloured left accents, stance pills, directional target chips, and reaction boxes.
The right-hand `CouncilDetails` pane holds the consensus readout, live Advance (`Auto` / `Each round` / `Each turn`) and Tone (`Floor` / `Straight`) switches, and Key points split into Clashing now and Aligned (the seats are the tiles on the floor, not listed again). Pause / Continue live in the prompt bar and Details, not the head (End and New council stay there). Write / Update verdict sits right under Consensus; the bar at the foot stays open after the verdict for follow-ups.

## The verdict

The route, the steps, and the dissent. The one hand-off (`councilHandoff`) is **Start a session on** Claude, Codex or
Antigravity: a new session in the folder, carrying the whole debate with `carryFrom()` (as Continue on does). Send to
Queue and Propose to Board were removed in ADR 0033.

## From a session: /council and the council tool

`/council [what to plan]` in any session (`councilPrompt()` in `src/core/walkthrough.ts`, expanded like /walkthrough)
asks the agent to write a self-contained question (the seats never see the conversation: goal, constraints, what was
decided, the files), call the `council` app tool, and turn the verdict into a plan, changing nothing until you say go.
The tool (`COUNCIL_TOOL`, a project tool, so it never asks permission; its description says to use it only when you ask)
goes to `councilFor()` in `src/main/council.ts`: a council in the session's folder on your usual table at the Auto pace,
the head showing "for <session>"; the call waits for the verdict and answers with it, the dissent and where the room
stood. A council from a session prefers that session's own Claude account. One council at a time: while one sits, the
tool says so. Ending the council early answers that it ended without a verdict. In the transcript the call shows like a
sub-agent (`CouncilCallRow` in `Council.tsx`): each seat's state and the round while it sits, then the verdict's first
line; clicking it opens Go > Council on the live room (`SHOW_COUNCIL`).

## Demo and tests

`QUILL_VIEW=council-call` puts a live council call in the Reach session (click Reach in the rail: the demo now starts on a blank session). `QUILL_VIEW=council` opens the demo room live (round 2, Antigravity talking), `council-verdict` on its verdict
(`demoCouncil()` in `src/main/demo.ts`). Demo and snapshot runs start no agent and hand off nothing.
`tests/council.test.ts` covers parsing, prompts, the order, seat names, the points, and a whole debate on fake engines.
