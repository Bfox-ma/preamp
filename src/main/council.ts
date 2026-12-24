// The Council in main (docs/systems/council.md): one debate at a time, on read-only engines of its own (never in
// lanes[], so they show in no session list and are disposed on close and quit). The room itself is
// src/core/council.ts; here are the engines, the IPC, and the verdict's hand-off (a session on one seat's agent).
// Seats are per account: any Claude account, the Codex login, the Antigravity login, the same agent or account twice.
// Demo and snapshot runs start no agent: the room is the fixed one in src/main/demo.ts.
import { AcpEngine } from '../core/acpEngine';
import { CodexEngine } from '../core/codexEngine';
import { CouncilRoom, seatNames, verdictText, type Agent, type CouncilPace, type CouncilTone, type CouncilWire, type Seat, type SeatEngine, type SeatSpec } from '../core/council';
import { Session } from '../core/session';
import { app } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { accountEnv, listAccounts, switchPlan } from './accounts';
import { demoCouncil } from './demo';
import { addLane, DEMO, focusLane, limitsSeen, noClaude, save, SNAPSHOT, win } from './index';
import { handle, on, push } from './ipc';

/** An account that can take a seat: its agent, label, colour, how much of its 5 hours is used, and whether it can sit. */
export type CouncilSeatOption = { accountId: string; agent: Agent; label: string; color?: string; pct?: number; ready: boolean };
export type CouncilHandoff = { kind: 'session'; seat: Seat };
/** Most seats at one table (each is a running agent). */
export const MAX_SEATS = 6;

let room: CouncilRoom | undefined;
/** The table the room was started with (for the verdict's hand-off to a seat's account). */
let table: SeatSpec[] = [];
/** Demo runs: the fixed room (with your question once you start one). */
let demoRoom: CouncilWire | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

const fake = () => DEMO || !!SNAPSHOT;

/** Every account that can sit: the Claude accounts in your switch order (left-out ones last), then Codex and
 *  Antigravity (not ready until signed in). */
function seatOptions(): CouncilSeatOption[] {
  const acc = listAccounts();
  const { order, off } = switchPlan();
  const rank = (id: string) => (off.includes(id) ? 1000 : 0) + (order.indexOf(id) < 0 ? 999 : order.indexOf(id));
  const claude = [...acc.accounts].sort((a, b) => rank(a.id) - rank(b.id));
  const pct = (id: string) => limitsSeen[id]?.five_hour?.pct;
  return [
    ...claude.map((a) => ({ accountId: a.id, agent: 'claude' as const, label: a.label, color: a.color, pct: pct(a.id), ready: true })),
    { accountId: acc.codex?.id ?? 'codex', agent: 'codex', label: acc.codex?.label ?? 'Codex', color: acc.codex?.color, pct: acc.codex ? pct(acc.codex.id) : undefined, ready: !!acc.codex || fake() },
    { accountId: acc.agy?.id ?? 'antigravity', agent: 'antigravity', label: acc.agy?.label ?? 'Antigravity', color: acc.agy?.color, pct: acc.agy ? pct(acc.agy.id) : undefined, ready: !!acc.agy || fake() },
  ];
}
/** The last table you started with (council.json in userData: account ids, one per seat). */
const tableFile = () => join(app.getPath('userData'), 'council.json');
function lastTable(): string[] {
  try {
    const t = (JSON.parse(readFileSync(tableFile(), 'utf8')) as { seats?: unknown }).seats;
    return Array.isArray(t) ? t.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
function keepTable(ids: string[]) {
  if (fake()) return;
  try {
    writeFileSync(tableFile(), JSON.stringify({ seats: ids }));
  } catch {
    /* a convenience: a new council just starts with the usual table */
  }
}
/** The table a new council starts with: the last one you sat (seats still signed in), else the Claude account with
 *  the most of its 5 hours left (not simply the first, which is usually the CLI's own login), Codex and Antigravity. */
function defaultTable(opts: CouncilSeatOption[], prefer?: string): string[] {
  // The CLI's own login ('default') is shared with the terminal and often signed out here: never picked for you while
  // a saved account exists (it failed seats that way, 2026-12-21). Accounts left out of the switch order are skipped too.
  const { off } = switchPlan();
  const tokens = opts.filter((o) => o.agent === 'claude' && o.accountId !== 'default' && !off.includes(o.accountId));
  const swap = (id: string) => (id === 'default' && tokens.length ? (tokens.find((t) => t.accountId === prefer) ?? best(tokens)).accountId : id);
  const last = lastTable().filter((id) => opts.some((o) => o.accountId === id && o.ready)).map(swap);
  if (last.length >= 2) return last.slice(0, MAX_SEATS);
  const claude = tokens.find((t) => t.accountId === prefer) ?? (tokens.length ? best(tokens) : opts.find((o) => o.agent === 'claude'));
  return [claude, ...opts.filter((o) => o.agent !== 'claude' && o.ready)].filter((o): o is CouncilSeatOption => !!o).map((o) => o.accountId);
}
/** The Claude account with the most of its 5 hours left; one with no reading yet counts as half used, not empty. */
const best = (xs: CouncilSeatOption[]) => [...xs].sort((a, b) => (a.pct ?? 50) - (b.pct ?? 50))[0];

/** The session that convened the room through its council tool, if one did. */
let from: string | undefined;
function wire(): CouncilWire | null {
  if (fake()) return demoRoom;
  return room ? { ...room.wire(), from } : null;
}
/** Tell the window, at most every 150 ms (engines stream fast). */
function changed() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    push(win, 'council', wire());
  }, 150);
}

/** A seat's engine: read-only (plan mode; the room refuses anything else), in the council's folder, on its account. */
function makeSeat(cwd: string, s: SeatSpec): SeatEngine {
  if (s.agent === 'codex') return { engine: new CodexEngine(cwd, { noClaude: noClaude() } as never), accountId: s.accountId };
  if (s.agent === 'antigravity') return { engine: new AcpEngine(cwd, { noClaude: noClaude() } as never), accountId: s.accountId };
  return { engine: new Session(cwd, { env: accountEnv(s.accountId ?? ''), noClaude: noClaude(), mode: 'plan' }), accountId: s.accountId };
}
/** End the debate and its engines (closing the screen's room, or quitting). */
export function closeCouncil() {
  room?.stop();
  room?.dispose();
  room = undefined;
  demoRoom = fake() ? null : demoRoom;
  changed();
}

let demoSeeded = false;
handle('councilGet', () => {
  // Screenshots: QUILL_VIEW=council opens on the live demo room, council-verdict on its verdict.
  const v = process.env.QUILL_VIEW;
  if (fake() && !demoSeeded && v?.startsWith('council')) {
    demoSeeded = true;
    demoRoom = demoCouncil(v === 'council-verdict');
  }
  const accounts = seatOptions();
  return { wire: wire(), accounts, table: defaultTable(accounts), max: MAX_SEATS };
});

type StartArgs = { cwd: string; question: string; seats: string[]; rounds: number; pace?: CouncilPace; tone?: CouncilTone };
handle('councilStart', (a: StartArgs) => {
  from = undefined;
  return start(a);
});
function start(a: StartArgs): { error?: string; wire?: CouncilWire } {
  const opts = seatOptions();
  const picked = (Array.isArray(a.seats) ? a.seats : []).map((id) => opts.find((o) => o.accountId === id && o.ready)).filter((o): o is CouncilSeatOption => !!o).slice(0, MAX_SEATS);
  if (!a.question.trim() || !a.cwd || picked.length < 2) return { error: 'Pick a folder, at least two seats and a question.' };
  const names = seatNames(picked);
  const seats: SeatSpec[] = picked.map((o, i) => ({ id: `s${i + 1}`, agent: o.agent, name: names[i], accountId: o.accountId }));
  const pace: CouncilPace = a.pace === 'round' || a.pace === 'turn' ? a.pace : 'auto';
  const tone: CouncilTone = a.tone === 'straight' ? 'straight' : 'floor';
  if (fake()) {
    demoRoom = { ...demoCouncil(), cwd: a.cwd, question: a.question.trim(), rounds: a.rounds, pace, tone };
    changed();
    return { wire: demoRoom };
  }
  closeCouncil();
  keepTable(picked.map((o) => o.accountId));
  table = seats;
  const r = new CouncilRoom({ id: `c${Date.now().toString(36)}`, cwd: a.cwd, question: a.question.trim(), seats, rounds: Math.min(6, Math.max(1, a.rounds | 0)), pace, tone, make: (s) => makeSeat(a.cwd, s), onChange: changed });
  room = r;
  void r.run().finally(changed);
  return { wire: wire() ?? undefined };
}

/** A session's council tool (/council): a debate in its folder on your usual table, at the usual pace; answers
 *  with the verdict (and the dissent and where the room stood) once it lands. One council at a time. */
export async function councilFor(cwd: string, session: string, question: string, rounds?: number, accountId?: string): Promise<{ ok: boolean; text: string }> {
  if (!question.trim()) return { ok: false, text: 'Give the council a question.' };
  if (fake()) {
    demoRoom = { ...demoCouncil(true), cwd, question: question.trim(), from: session };
    changed();
    return { ok: true, text: `Demo run: no council met. ${verdictText(demoRoom.verdict!)}` };
  }
  const busy = room && (room.status === 'running' || room.status === 'paused' || room.status === 'verdict');
  if (busy) return { ok: false, text: `A council is already sitting (${room!.question.slice(0, 80)}). Wait for it, or ask the user to end it (Go > Council).` };
  const r = start({ cwd, question, seats: defaultTable(seatOptions(), accountId), rounds: Math.min(5, Math.max(1, rounds ?? 3)) });
  if (r.error || !room) return { ok: false, text: r.error ?? 'The council could not start.' };
  from = session;
  changed();
  const mine = room;
  await new Promise<void>((res) => {
    const tick = setInterval(() => {
      if (mine !== room || mine.status === 'done' || mine.status === 'stopped' || mine.status === 'error') (clearInterval(tick), res());
    }, 1000);
  });
  const w = mine.wire();
  if (!w.verdict) return { ok: false, text: w.status === 'error' ? `The council stopped on an error: ${w.error ?? 'unknown'}.` : 'The user ended the council before it reached a verdict.' };
  const seats = w.seats.map((s) => s.name).join(', ');
  const stand = w.points
    .slice(0, 6)
    .map((p) => {
      const against = p.stands.filter((x) => x.stand === 'against').map((x) => w.seats.find((s) => s.seat === x.seat)?.name ?? x.seat);
      return `- ${p.text}${against.length ? ` (disputed by ${against.join(', ')})` : ''}`;
    })
    .join('\n');
  return {
    ok: true,
    text: `The council (${seats}) met for ${w.round} round${w.round === 1 ? '' : 's'}.\n\n${verdictText(w.verdict)}${stand ? `\n\nWhere the room stood:\n${stand}` : ''}\n\nThe whole debate is on the user's Council screen (Go > Council).`,
  };
}
on('councilSay', (text: string) => {
  if (fake() && demoRoom) {
    demoRoom = { ...demoRoom, interjections: [...demoRoom.interjections, { id: Date.now(), text, at: Date.now(), round: demoRoom.round }] };
    return changed();
  }
  void room?.interject(text);
});
on('councilPause', (paused: boolean) => {
  if (fake() && demoRoom) return ((demoRoom = { ...demoRoom, status: paused ? 'paused' : 'running', pausedReason: paused ? 'manual' : undefined }), changed());
  room?.pause(paused);
});
on('councilStep', () => room?.step());
on('councilPace', (pace: CouncilPace) => {
  if (fake() && demoRoom) return ((demoRoom = { ...demoRoom, pace }), changed());
  room?.setPace(pace);
});
on('councilTone', (tone: CouncilTone) => {
  if (fake() && demoRoom) return ((demoRoom = { ...demoRoom, tone }), changed());
  room?.setTone(tone);
});
on('councilVerdict', () => {
  if (fake() && demoRoom) return ((demoRoom = demoCouncil(true, demoRoom)), changed());
  room?.askVerdict();
});
on('councilClose', () => closeCouncil());

/** The verdict carried on: a new session (the debate as its context). */
handle('councilHandoff', async (h: CouncilHandoff) => {
  const w = wire();
  const v = w?.verdict;
  if (!w || !v) return { ok: false, text: 'There is no verdict yet.' };
  if (fake()) return { ok: true, text: 'Demo run: no session started.' };
  const s = table.find((x) => x.id === h.seat);
  if (!s) return { ok: false, text: 'That seat is gone.' };
  const l = addLane(w.cwd, s.agent === 'claude' ? { accountId: s.accountId, autoName: 'Council verdict' } : { engine: s.agent, autoName: 'Council verdict' });
  if (room) l.session.carryFrom({ name: 'Council', agent: 'Council' }, room.entries());
  focusLane(l.id);
  save();
  return { ok: true, text: 'Started a session with the verdict.', laneId: l.id };
});
