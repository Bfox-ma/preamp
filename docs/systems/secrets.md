# Saved secrets (request_env)

Values the user saved once (a database URL, an API key), handed to the commands the app starts for a session, by name and
only after the user says yes in the chat. Why it works this way: ADR 0036.

## The path of a value

1. Saved: Settings > Accounts, Secrets (`secretSave` channel). `badName()` and `badValue()` refuse what cannot be used or
   hidden; the rest is encrypted (`safeStorage`) into `%APPDATA%\quill\secrets.json`. `secretNames` returns names only.
2. Asked: `request_env` goes through `projectTool()` to `requestEnv()`. A name that is not saved is refused without a
   box. Else `hostAsk` raises 'Use saved secrets' (tool `SECRET_ASK`) with the names and the reason, every time.
3. Granted: the names are kept per session in memory (`dropGrants()` when it closes).
4. Used: `secretsFor()` decrypts as a command starts. `serverTool()` puts them in a dev server's environment;
   each engine's `shell()` puts them in a `!` command's (`SessionOptions.secrets`).
5. Hidden: `streamHider()` cleans a server's output before it reaches its buffer or log file; `hider()` cleans a `!`
   command's output before the row and the text the agent gets.

## Key symbols
- `src/main/secrets.ts`: `requestEnv()`, `secretsFor()`, `dropGrants()`
- `src/core/secrets.ts`: `askedNames()`, `badName()`, `badValue()`, `hider()`, `streamHider()`, `SECRET_ASK`

## Traps
- Never pass these variables to an engine's own process (`setEnv`): its shell tool could print them.
- Anything new that starts a command with `secretsFor()` must clean that command's output with `hide`.
- A `secrets.json` that cannot be read is never written over; saving then fails with its path.

## Verify
- `tests/secrets.test.ts`: names, requests, hiding (every way to cut a stream).
- `npx tsx --experimental-test-module-mocks --test scripts/check-secrets.ts`: saving, asking, granting, a real dev server
  and a real `!` command on every engine, against a stand-in Electron. No tokens.
