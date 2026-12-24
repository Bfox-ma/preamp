# Security policy

## Reporting a vulnerability

Please report security problems privately through GitHub's
[private vulnerability reporting](https://github.com/i-hunter54/preamp/security/advisories/new)
(the **Report a vulnerability** button on the repository's **Security** tab). Do not open a public issue for them.

Include what you found, how to reproduce it, and what an attacker could do with it. You will get an answer in the
advisory thread, and a fix is credited to you unless you would rather stay anonymous.

## Scope

Preamp is a desktop app that drives the agent CLIs you have installed. Reports are most useful about:

- anything that lets a web page, a repository or an agent's output run commands or read files outside what the user
  approved
- leaks of saved tokens or secrets (stored with Windows DPAPI under `%APPDATA%\preamp`)
- the app pushing, merging or sending data without the user's confirmation

Problems in Claude Code, OpenAI Codex or Google Antigravity themselves belong with their own vendors.

## Supported versions

Only the latest commit on `main` is supported.
