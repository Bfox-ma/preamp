// Is a terminal's command still running (the Terminal tab's lamp, src/main/terminals.ts)? Windows gives no cheap answer
// (reading the process table takes over a second), so it is read from what the terminal shows: running from Enter until
// the last line is a prompt again. The prompt's own ending is learned from the line you typed on. No Electron.

/** The last line on screen of raw terminal output: control sequences out, a cursor move to a row starts a new line. */
export function lastLine(raw: string): string {
  const text = raw
    .slice(-4000)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[\d;]*[Hf]/g, '\n')
    .replace(/\x1b\[[?>=!]?[\d;]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-_=>78]/g, '');
  const lines = text.split(/\r?\n/).map((l) => l.slice(l.lastIndexOf('\r') + 1).trimEnd());
  return lines.reverse().find((l) => l) ?? '';
}
const ENDS = new Set(['>', '$', '#', '\u276f', '\u03bb', '\u279c']);

export class TermBusy {
  busy = false;
  private end?: string;
  private typed = false;
  /** You typed `data` with `screen` printed so far. */
  input(data: string, screen: string) {
    // The terminal itself answering the shell (focus, cursor position, its attributes) is not typing.
    if (this.busy || /^\x1b\[(?:[IO]|\d+;\d+R|[?>])/.test(data)) return;
    if (!this.typed) {
      const c = lastLine(screen).slice(-1);
      // A letter or a digit is no prompt: the shell is still starting.
      if (c && !/[\p{L}\p{N}]/u.test(c)) this.end = c;
      this.typed = true;
    }
    if (data.includes('\r')) this.busy = true;
  }
  /** The terminal printed something: `screen` is everything so far. */
  output(screen: string) {
    if (!this.busy) return;
    const c = lastLine(screen).slice(-1);
    if (this.end ? c === this.end : ENDS.has(c)) {
      this.busy = false;
      this.typed = false;
    }
  }
}
