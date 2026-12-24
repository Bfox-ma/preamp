// Real-SDK check of the app's draft tool (ADR 0025), on Haiku at low effort (spends a cent or two).
// Asks for an email; the draft tool must be called with kind email, the address and a body, without a
// permission box (default mode), and the session must draw it (a tool entry whose call carries the draft).
// Then an edit of the draft must reach Claude with the next prompt, unseen in the prompt row and gone on read-back.
// Usage: npx tsx scripts/check-draft.ts
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanPrompt, Session, type ToolCall } from '../src/core/session.js';
import { DRAFT_TOOL } from '../src/core/tools.js';
import { draftNote, draftText } from '../src/core/draft.js';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const cwd = mkdtempSync(join(tmpdir(), 'quill-draft-'));
  const s = new Session(cwd, { mode: 'default' });
  s.setModel(process.env.DRAFT_MODEL ?? 'haiku');
  s.setEffort('low');
  let asked = false;
  s.subscribe(() => {
    if (s.state.pending) asked = true;
  });
  const t0 = Date.now();
  await s.send("Draft a short email to dana@example.com asking to move Friday's meeting to Monday.");
  while (s.state.busy && Date.now() - t0 < 120_000) await wait(200);
  const calls = s.state.entries.flatMap((e) => (e.kind === 'tools' ? e.calls : [])) as ToolCall[];
  for (const e of s.state.entries) {
    if (e.kind === 'tools') e.calls.forEach((c) => console.log(`  tools: ${c.label}(${c.arg}) ${c.status}`));
    else console.log(`  ${e.kind}: ${'text' in e ? String(e.text).slice(0, 120).replace(/\n/g, ' ') : ''}`);
  }
  const c = calls.find((x) => x.name === DRAFT_TOOL);
  const d = c?.draft;
  if (d) console.log('draft:', JSON.stringify(d));
  const checks: [string, boolean][] = [
    ['draft tool called', !!c],
    ['call finished ok', c?.status === 'ok'],
    ['kind email', d?.kind === 'email'],
    ['to has the address', !!d?.to?.includes('dana@example.com')],
    ['body not empty', !!d?.body.trim()],
    ['no permission box', !asked],
    ['row drawn as Draft(...)', c?.label === 'Draft' && !!c.arg],
  ];
  // An edit reaches Claude with the next prompt, the prompt row stays as typed, and the note is stripped on read-back.
  if (c && d) {
    const edited = draftText({ ...d, body: `${d.body}\nP.S. PINEAPPLE` });
    s.editDraft(c.id, edited);
    const n = s.state.entries.length;
    await s.send('Reply with only the last line of the current draft body, nothing else.');
    while (s.state.busy && Date.now() - t0 < 180_000) await wait(200);
    const after = s.state.entries.slice(n);
    const reply = after.map((e) => (e.kind === 'assistant' ? e.text : '')).join('\n');
    console.log(`  reply after edit: ${reply.slice(0, 120)}`);
    const shown = after.find((e) => e.kind === 'user');
    checks.push(['edit reached Claude', /PINEAPPLE/.test(reply)]);
    checks.push(['prompt row shows only what was typed', !!shown && shown.kind === 'user' && !/draft-edit|PINEAPPLE/.test(shown.text)]);
    checks.push(['note stripped on read-back', cleanPrompt(`${draftNote('email to dana', edited)}\nok`) === 'ok']);
  }
  for (const [name, ok] of checks) console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
  const ok = checks.every(([, v]) => v);
  console.log(ok ? 'PASS' : 'FAIL');
  console.log(`cost $${s.state.costUsd.toFixed(3)}`);
  s.dispose?.();
  process.exit(ok ? 0 : 1);
}
void main();
