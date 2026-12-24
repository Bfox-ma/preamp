# 0028: Codex sessions behave as Codex inside the app's shell

Date: 2026-12-15. Status: accepted (the user's ask: "middle path, and yes give it the app's tools").

## Context

ADR 0001 makes the chat copy terminal Claude Code. A Codex session (src/core/codexEngine.ts) runs a different agent
with its own tools, approvals, sandbox and commands. Making it act like Claude Code would mean faking features it
lacks (file rewind, /btw, hooks, sub-agents, plan-and-approve); leaving it bare would lose the app's tools.

## Decision

The middle path. A Codex session keeps the app's shell: the rail, panes, the chat's look (ADR 0026), tool rows,
approval and question boxes, Details, resume, fork. Inside it Codex behaves as Codex: its sandbox decides what needs
an approval, plan mode is its read-only sandbox, /compact and skills are Codex's own, rewind cuts the chat only.
What it lacks is hidden, not faked: the engine lists it in `State.lacks` and the UI drops those controls
(`CLAUDE_ONLY` commands, the account chip, file rewind). The app's own tools reach Codex as an MCP server served on
localhost (src/core/mcpBridge.ts), the same walkServer Claude gets in process.

## Consequences

ADR 0001 stays for Claude sessions. In Codex sessions the CLI parity rule gives way where Codex differs; new
features name which engines they work on and check `State.lacks` or `State.engine`. Each Codex session opens one
localhost port, reachable only with its secret path.
