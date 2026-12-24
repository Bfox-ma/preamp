# 0036. Saved secrets, granted by name

Status: Accepted (2026-12-22)

## Context

Work that needs a database URL or an API key ends with the value pasted into the chat, where it stays in the
transcript and goes to the model. The user wanted the app to hold such values and hand them to commands without the
agent seeing them.

## Decision

Settings > Accounts has a Secrets part: a name and a value, encrypted with Windows DPAPI in
`%APPDATA%\quill\secrets.json`. The value goes to main once and is never shown again; only names come back.

An agent on any engine calls `request_env(names, reason)`. The app's own box shows the exact names and the reason, every
time: no "always", and no session mode or earlier answer skips it. On yes, the session's commands that the app itself
starts get the variables until the session closes: servers started with `dev_server`, and the user's `!` commands.

**The variables do not go into the agent's own process.** Its shell tool runs inside that process, so one `echo` would
put the value in the transcript and the model's context, and the app cannot edit that output on every engine. What the app starts
itself, it can clean: the values are replaced with `[NAME hidden]` in the server's log (on screen, in the file, in the
tool's answers) and in a `!` command's output, including a URL's password on its own and a value split over chunks or lines.

## Consequences

- An agent's own shell commands do not have the secret. A script that needs one runs through `dev_server` or as the
  user's `!` command. This is the price of the value staying out of the conversation.
- This keeps a value from leaking by accident. It is not a sandbox: a program started with the secret can still write it
  to a file, encode it or send it away, so what gets started still matters.
- Names that steer Windows, the agents or the app (`PATH`, `NODE_OPTIONS`, `ANTHROPIC_*`, ...) and values under 6
  characters are refused.
- Grants live in memory only. Removing a secret takes it from every session's next command; a running server keeps it
  until it is stopped.
- Another program running as the same Windows user can decrypt the file, as with the saved account tokens.
