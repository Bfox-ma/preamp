// The Council (docs/systems/council.md): Claude, Codex and Antigravity deliberate on one question in a shared room.
// Each seat is a real read-only Engine kept for the whole debate (its prompt cache stays warm, its tool calls are the
// trace). Round 1 is blind and in parallel, so nobody anchors on whoever finished first; from round 2 the floor
// rotates turn by turn and each seat sees what was said since it last spoke. It stops early once every seat agrees,
// or at the round cap, and one seat writes the verdict. Pure prompt and parsing helpers first (tests/council.test.ts),
// then CouncilRoom, which runs the debate on engines a factory makes (main's real ones; none in demo runs).
import type { Engine } from './engine.js';
import type { Entry } from './state.js';
import { readOnlyCommand } from './opinion.js';

/** The agent behind a seat. */
export type Agent = 'claude' | 'codex' | 'antigravity';
export const AGENT_NAME: Record<Agent, string> = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };
/** A seat's id (seats are per account: two Claude accounts can both sit, or one account twice). */
export type Seat = string;
/** A seat at the table: its agent, the account it runs on, and the name the others call it. */
export type SeatSpec = { id: Seat; agent: Agent; name: string; accountId?: string; model?: string };

/** Names for a table: the agent's name, with the account's label when that agent sits more than once
 *  ('Claude (Work)', 'Claude (Personal)'), and a number when one account sits twice. */
export function seatNames(seats: { agent: Agent; label?: string }[]): string[] {
  const count = (a: Agent) => seats.filter((s) => s.agent === a).length;
  const base = seats.map((s) => (count(s.agent) > 1 && s.label && s.label !== AGENT_NAME[s.agent] ? `${AGENT_NAME[s.agent]} (${s.label})` : AGENT_NAME[s.agent]));
  return base.map((n, i) => {
    const same = base.filter((x) => x === n).length;
    return same > 1 ? `${n} ${base.slice(0, i + 1).filter((x) => x === n).length}` : n;
  });
}

/** What a turn does to the debate (the seat names it on its STANCE line). */
export const STANCES = ['PROPOSAL', 'CHALLENGE', 'REFINING', 'CONCEDING', 'CONVERGING', 'AGREE'] as const;
export type Stance = (typeof STANCES)[number] | 'NOTE';

/** One row of a turn's trace: a tool call or a note the seat made while it worked. */
export type TraceRow = { tool: string; arg: string; status: 'running' | 'ok' | 'error' | 'denied'; out?: string };

export type CouncilTurn = {
  id: number;
  seat: Seat;
  /** The seat's name at this table (what the others call it). */
  name: string;
  agent: Agent;
  round: number;
  stance: Stance;
  headline: string;
  /** The argument in plain prose (the header lines and takeaways taken out). */
  body: string;
  takeaways: string[];
  /** Who it answers (seat names as written). */
  to: string[];
  agreed: boolean;
  trace: TraceRow[];
  ms: number;
  at: number;
  error?: string;
  /** After a turn (round 2 on), each other seat may answer it in a line or two, or pass. */
  reactions?: Reaction[];
};

/** A short answer to someone else's turn: agree, object, add, or pass (nothing to add). */
export const TAKES = ['AGREE', 'OBJECT', 'ADD', 'PASS'] as const;
export type Take = (typeof TAKES)[number];
export type Reaction = { seat: Seat; name: string; agent: Agent; take: Take; text: string; ms: number; at: number; error?: string };

/** You, from the prompt bar: added to what each seat hears next. */
export type Interjection = { id: number; text: string; at: number; round: number };

export type Verdict = { by: Seat; route: string; body: string; dissent: string[]; at: number; error?: string };

export type SeatState = 'waiting' | 'reading' | 'talking' | 'reacting' | 'listening' | 'up-next' | 'agreed' | 'error' | 'off';

export type SeatWire = {
  seat: Seat;
  agent: Agent;
  name: string;
  model?: string;
  /** The account it runs on (its mark and colour). */
  accountId?: string;
  state: SeatState;
  /** What it does right now ('Read src/x.ts'), while it works. */
  activity?: string;
  /** Its words so far while it talks (header lines parsed out). */
  live?: { stance: Stance; headline: string; body: string; takeaways: string[]; to: string[] };
  reads: number;
  ms?: number;
};

/** A point on the table (Where the room stands): a seat's takeaway, and where each seat stands on it. */
export type Stand = 'backs' | 'against' | 'silent';
export type CouncilPoint = { text: string; by: Seat; stands: { seat: Seat; stand: Stand }[] };

/** How the debate advances: straight through, pausing after each round, or pausing after each seat's turn. */
export type CouncilPace = 'auto' | 'round' | 'turn';
/** Debate style: parliamentary floor-debate flair on real disagreements, or strictly dry engineering review. */
export type CouncilTone = 'floor' | 'straight';
export type PauseReason = 'manual' | 'round' | 'turn';

export type CouncilStatus = 'running' | 'paused' | 'verdict' | 'done' | 'stopped' | 'error';

export type CouncilWire = {
  id: string;
  cwd: string;
  question: string;
  rounds: number;
  round: number;
  pace: CouncilPace;
  tone: CouncilTone;
  pausedReason?: PauseReason;
  status: CouncilStatus;
  seats: SeatWire[];
  turns: CouncilTurn[];
  interjections: Interjection[];
  /** Where the room stands: each seat's latest takeaways and who backs or argues against them (`pointsOf()`). */
  points: CouncilPoint[];
  verdict?: Verdict;
  /** The turn the other seats are answering right now (its id), while they do. */
  reactingTo?: number;
  /** Asked for: the verdict comes after the turn now running. */
  verdictAsked?: boolean;
  error?: string;
  startedAt: number;
  /** Convened by a session's council tool (/council): its name; the verdict goes back to it. */
  from?: string;
};

// ---------------------------------------------------------------- prompts

const FORMAT = [
  'Start your reply with these four lines, then your argument in plain prose (under 200 words), then up to three takeaways:',
  `STANCE: one of ${STANCES.join(', ')}`,
  'HEADLINE: your position in one line',
  'TO: the seats you answer, by name, or none',
  'AGREED: yes if you would sign the best route as it stands now, else no',
  '',
  '<your argument>',
  '',
  'TAKEAWAYS:',
  '- <short point>',
].join('\n');

const RULES = [
  'You are read-only: read and search the code as much as you need to back a claim, but change nothing, run nothing that writes, and do not ask the user questions.',
  'If you use shell commands to inspect the repo, run one simple read-only command at a time (e.g. git ls-files, rg, Get-ChildItem): no ";" chains or "{}" scriptblocks.',
  'Name files and symbols. No polite filler: agree, challenge, verify in the code, refine or concede.',
  'Do not call ExitPlanMode or write a plan file: your reply is your turn.',
].join(' ');

const DENIED_NUDGE = [
  'A command was blocked by the read-only guard (only simple single read-only commands without ";" chains or "{}" scriptblocks are allowed).',
  'Continue with file reads or simple single read-only commands and write your reply now.',
  '',
  FORMAT,
].join('\n');

const FLOOR_TONE = [
  'Voice (floor debate): Your technical judgment comes first — NEVER invent fake disagreement, NEVER defend a weak idea for theater, and NEVER let rhetoric sway your engineering conclusion.',
  'When you genuinely agree, agree plainly and briefly with zero complaint or drama.',
  'When you genuinely think another seat\'s proposal is flawed, overengineered, or misses the code, you may address the room with sharp parliamentary or primary-stage debate flair ("To my fellow council members...", "With respect to <seat>, ...", "Let the record show <file> only has...").',
  'Attack only the idea, back every claim with real files and symbols, and keep HEADLINE, TAKEAWAYS, and the VERDICT 100% dry, factual, and unaffected by the banter.',
].join(' ');

const toneLine = (tone: CouncilTone) => (tone === 'floor' ? FLOOR_TONE : '');

const others = (me: SeatSpec, seats: SeatSpec[]) => seats.filter((s) => s.id !== me.id).map((s) => s.name);

/** Round 1: the question, blind (nobody has spoken yet). */
export function openingPrompt(question: string, me: SeatSpec, seats: SeatSpec[], rounds: number, tone: CouncilTone = 'floor'): string {
  const rest = others(me, seats);
  const twin = seats.some((s) => s.id !== me.id && s.agent === me.agent);
  return [
    `You are ${me.name}, one seat in a council with ${rest.join(' and ') || 'no one else'}, deliberating a question about the code in this folder for the user (the moderator). Up to ${rounds} rounds; this is round 1, and you answer blind: you will see the others' openings next round.${twin ? ' Another seat runs on the same agent as you: think for yourself, do not defer to it.' : ''}`,
    RULES,
    ...(tone === 'floor' ? [toneLine(tone)] : []),
    '',
    FORMAT,
    '',
    '<question>',
    question.trim(),
    '</question>',
  ].join('\n');
}

/** Round 2 on (or a post-verdict follow-up): what was said since this seat last spoke, and the moderator's words. */
export function turnPrompt(
  me: SeatSpec,
  round: number,
  rounds: number,
  heard: CouncilTurn[],
  said: Interjection[],
  opts: { tone?: CouncilTone; followUp?: boolean; verdict?: Verdict } = {},
): string {
  const tone = opts.tone ?? 'floor';
  const lines = [opts.followUp ? 'Follow-up after the verdict. Since you last spoke:' : `Round ${round} of ${rounds}. Since you last spoke:`, ''];
  if (opts.verdict && opts.verdict.by !== me.id) {
    lines.push(`Previous council verdict: ${opts.verdict.route}`, ...(opts.verdict.body ? [opts.verdict.body] : []), '');
  }
  for (const t of heard) {
    if (t.seat === me.id) {
      const back = replyLines(t, me.id);
      if (back.length) lines.push('Answers to your last turn:', ...back, '');
      continue;
    }
    const reacted = !!t.reactions?.some((r) => r.seat === me.id);
    lines.push(`${t.name} (round ${t.round}, ${t.stance}${t.agreed ? ', agreed' : ''}): ${t.headline}`);
    // This seat already saw the full turn when asked to react; skip repeating the body and takeaways.
    if (!reacted) {
      if (t.body) lines.push(t.body);
      if (t.takeaways.length) lines.push(...t.takeaways.map((x) => `- ${x}`));
    }
    lines.push(...replyLines(t, me.id));
    lines.push('');
  }
  for (const i of said) lines.push(`The moderator: ${i.text}`, '');
  if (!heard.length && !said.length && !opts.verdict) lines.push('(nothing new)', '');
  lines.push(
    opts.followUp
      ? `Your turn, ${me.name}. Answer the moderator's follow-up and the other seats directly: check claims in the code, keep what still holds, challenge what breaks, or update your position.`
      : `Your turn, ${me.name}. Answer the others directly: check their claims in the code, challenge what is wrong, refine what is close, concede what is right. Say AGREED: yes only when you would sign the best route as it stands.${round === rounds ? ' This is the last round: converge.' : ''}`,
    ...(tone === 'floor' ? [toneLine(tone)] : []),
    '',
    FORMAT,
  );
  return lines.join('\n');
}

/** A turn's answers as prompt lines ('  Claude objects: ...'), passes and this seat's own left out. */
function replyLines(t: CouncilTurn, me: Seat): string[] {
  return (t.reactions ?? []).filter((r) => r.take !== 'PASS' && !r.error && r.seat !== me).map((r) => `  ${r.name} ${TAKE_VERB[r.take]}: ${r.text}`);
}
export const TAKE_VERB: Record<Take, string> = { AGREE: 'agrees', OBJECT: 'objects', ADD: 'adds', PASS: 'passes' };

/** After someone's turn: answer it in a line or two, or pass. */
export function reactionPrompt(me: SeatSpec, t: CouncilTurn, tone: CouncilTone = 'floor'): string {
  return [
    `${t.name} just took its turn (round ${t.round}, ${t.stance}): ${t.headline}`,
    t.body,
    ...t.takeaways.map((x) => `- ${x}`),
    '',
    `${me.name}, you may answer ${t.name} before the next turn, or pass. Only answer if it matters: a mistake, a missing point, or real agreement worth saying. Be blunt and direct, talk to ${t.name} by name, at most two sentences, no tool calls: this is a quick reply, not your turn.${tone === 'floor' ? ' If you genuinely agree, agree plainly with zero drama; if you strongly object to a flawed idea, you may push back with sharp floor-debate wit backed by code facts — never fake disagreement.' : ''} Reply in this form:`,
    'REACT: one of AGREE, OBJECT, ADD, PASS',
    '<one or two sentences, or nothing if PASS>',
  ].join('\n');
}

/** A reply to a reaction prompt: its take and words (no REACT line: a short reply is an ADD, an empty one a PASS). */
export function parseReaction(text: string): { take: Take; text: string } {
  const lines = text.replace(/\r\n/g, '\n').trim().split('\n');
  let take: Take | undefined;
  const rest: string[] = [];
  for (const l of lines) {
    const m = !take && l.match(/^\s*(?:[*_#>\s-]*)REACT\s*(?:[*_]*)\s*:\s*(?:[*_]*)\s*([A-Za-z]+)\W*(.*)$/i);
    if (m) {
      const k = m[1].toUpperCase();
      take = (TAKES as readonly string[]).includes(k) ? (k as Take) : k.startsWith('DISAGREE') ? 'OBJECT' : 'ADD';
      if (m[2].trim()) rest.push(m[2].trim());
    } else rest.push(l);
  }
  const words = rest.join(' ').replace(/\s+/g, ' ').trim();
  if (!take) take = !words || /^pass\.?$/i.test(words) ? 'PASS' : 'ADD';
  return { take, text: take === 'PASS' ? '' : words };
}

/** The verdict, written by one seat once the debate ends. */
export function verdictPrompt(heard: CouncilTurn[], said: Interjection[]): string {
  const lines = ['The debate is over. Since you last spoke:', ''];
  for (const t of heard) lines.push(`${t.name} (${t.stance}): ${t.headline}`, t.body, ...replyLines(t, ''), '');
  for (const i of said) lines.push(`The moderator: ${i.text}`, '');
  lines.push(
    "Write the council's verdict for the user, fairly: the route most of the council backs, not just your own. Keep the verdict strictly factual, neutral, and engineering-focused — no debate theatrics in the final route. Start with these lines:",
    'VERDICT: the agreed route in one line',
    '',
    'Then the route as a few concrete steps (files and symbols), then:',
    'DISSENT:',
    '- each remaining disagreement and who holds it, or "- none"',
  );
  return lines.join('\n');
}

// ---------------------------------------------------------------- parsing

const HEAD = /^\s*(?:[*_#>\s-]*)(STANCE|HEADLINE|TO|AGREED|VERDICT)\s*(?:[*_]*)\s*:\s*(?:[*_]*)\s*(.*?)\s*(?:[*_]*)\s*$/i;
const LIST_HEAD = /^\s*(?:[*_#\s]*)(TAKEAWAYS|DISSENT)\s*(?:[*_]*)\s*:?\s*(?:[*_]*)\s*$/i;
const ITEM = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/;

const firstSentence = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  const m = t.match(/^(.{12,160}?[.!?])(\s|$)/);
  return (m ? m[1] : t.slice(0, 140)).trim();
};

/** A seat's reply as a turn: the header lines if it wrote them, else plain prose (never blank). */
export function parseTurn(text: string): Pick<CouncilTurn, 'stance' | 'headline' | 'body' | 'takeaways' | 'to' | 'agreed'> {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const head: Record<string, string> = {};
  const body: string[] = [];
  const takeaways: string[] = [];
  let inList = false;
  for (const raw of lines) {
    const h = raw.match(HEAD);
    if (h && !inList) {
      head[h[1].toUpperCase()] = h[2];
      continue;
    }
    if (LIST_HEAD.test(raw) && /TAKEAWAYS/i.test(raw)) {
      inList = true;
      continue;
    }
    if (inList) {
      const it = raw.match(ITEM);
      if (it) takeaways.push(it[1].trim());
      else if (raw.trim() && takeaways.length) takeaways[takeaways.length - 1] += ` ${raw.trim()}`;
      continue;
    }
    body.push(raw);
  }
  const prose = body.join('\n').replace(/^\s+|\s+$/g, '').replace(/\n{3,}/g, '\n\n');
  const st = (head.STANCE ?? '').toUpperCase().replace(/[^A-Z]/g, '');
  const stance: Stance = (STANCES as readonly string[]).includes(st) ? (st as Stance) : st.startsWith('CONCED') ? 'CONCEDING' : st.startsWith('CONVERG') ? 'CONVERGING' : st.startsWith('PROPOS') ? 'PROPOSAL' : st.startsWith('AGREE') ? 'AGREE' : 'NOTE';
  const to = (head.TO ?? '')
    .split(/[,&]|\band\b/i)
    .map((x) => x.trim().replace(/^@/, ''))
    .filter((x) => x && !/^(none|nobody|n\/a|-)$/i.test(x));
  const agreedWord = (head.AGREED ?? '').toLowerCase();
  const agreed = /^(yes|y|true|agreed)\b/.test(agreedWord) || (!head.AGREED && stance === 'AGREE');
  return {
    stance,
    headline: head.HEADLINE?.trim() || firstSentence(prose || text) || '(no answer)',
    body: prose || (head.HEADLINE ? '' : text.trim()),
    takeaways: takeaways.slice(0, 5),
    to,
    agreed,
  };
}

/** The verdict seat's reply: route, the steps, and the dissent list (plain prose when it ignored the format). */
export function parseVerdict(text: string): Pick<Verdict, 'route' | 'body' | 'dissent'> {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let route = '';
  const body: string[] = [];
  const dissent: string[] = [];
  let inDissent = false;
  for (const raw of lines) {
    const h = raw.match(HEAD);
    if (h && h[1].toUpperCase() === 'VERDICT' && !route) {
      route = h[2];
      continue;
    }
    if (LIST_HEAD.test(raw) && /DISSENT/i.test(raw)) {
      inDissent = true;
      continue;
    }
    if (inDissent) {
      const it = raw.match(ITEM);
      if (it && !/^none\.?$/i.test(it[1].trim())) dissent.push(it[1].trim());
      continue;
    }
    body.push(raw);
  }
  const prose = body.join('\n').trim();
  return { route: route.trim() || firstSentence(prose || text) || '(no verdict)', body: prose, dissent };
}

/** Every seat's latest turn says AGREED: yes (and each seat has spoken since round 1). */
export function allAgree(turns: CouncilTurn[], seats: Seat[]): boolean {
  if (!seats.length) return false;
  return seats.every((s) => {
    const last = [...turns].reverse().find((t) => t.seat === s && !t.error);
    return !!last && last.agreed;
  });
}

const SIDES: Partial<Record<Stance, Stand>> = { CHALLENGE: 'against', CONCEDING: 'backs', CONVERGING: 'backs', REFINING: 'backs', AGREE: 'backs' };
/**
 * Where the room stands, read from the turns (no extra model call): each seat's latest takeaways (its headline when it
 * gave none) are the points. A seat that answered the author since then backs it (conceding, converging, refining,
 * agreeing) or argues against it (a challenge); two seats that both say AGREED back each other; anyone else has not
 * said. A heuristic: it is only as good as the seats' TO lines and takeaways.
 */
export function pointsOf(turns: CouncilTurn[], seats: { id: Seat; name: string }[], cap = 6): CouncilPoint[] {
  const latest = new Map<Seat, CouncilTurn>();
  for (const t of turns) if (!t.error) latest.set(t.seat, t);
  const points: (CouncilPoint & { score: number })[] = [];
  for (const [owner, l] of latest) {
    const author = seats.find((s) => s.id === owner)?.name ?? l.name;
    const stands = seats.map(({ id }) => {
      if (id === owner) return { seat: id, stand: 'backs' as Stand };
      const o = latest.get(id);
      const answers = !!o && o.at > l.at && o.to.some((x) => x.toLowerCase().includes(author.toLowerCase()) || author.toLowerCase().includes(x.toLowerCase()));
      if (answers && SIDES[o!.stance]) return { seat: id, stand: SIDES[o!.stance]! };
      const r = l.reactions?.find((x) => x.seat === id && !x.error);
      if (r?.take === 'AGREE') return { seat: id, stand: 'backs' as Stand };
      if (r?.take === 'OBJECT') return { seat: id, stand: 'against' as Stand };
      return { seat: id, stand: (o?.agreed && l.agreed ? 'backs' : 'silent') as Stand };
    });
    const score = stands.filter((s) => s.stand === 'backs').length - stands.filter((s) => s.stand === 'against').length;
    for (const text of (l.takeaways.length ? l.takeaways : [l.headline]).slice(0, 2)) points.push({ text, by: owner, stands, score });
  }
  const seen = new Set<string>();
  return points
    .filter((p) => {
      const k = p.text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      return !seen.has(k) && !!seen.add(k);
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, cap)
    .map(({ score: _s, ...p }) => p);
}

/** Who speaks in round r (2+): the order rotates each round so nobody always goes first. */
export function speakingOrder(seats: Seat[], round: number): Seat[] {
  if (seats.length < 2) return seats;
  const k = (round - 2) % seats.length;
  return [...seats.slice(k), ...seats.slice(0, k)];
}

/** The trace of a turn: the engine's tool calls and notes from entry index `from` on. */
export function traceOf(entries: Entry[], from: number, cap = 80): TraceRow[] {
  const rows: TraceRow[] = [];
  for (const e of entries.slice(from)) {
    if (e.kind === 'tools')
      for (const c of e.calls)
        rows.push({ tool: c.label || c.name, arg: c.arg ?? c.summary ?? '', status: c.rejected || c.denial ? 'denied' : c.status, out: c.result?.summary || c.result?.body?.[0] || undefined });
    else if (e.kind === 'assistant' && e.narration && e.text.trim()) rows.push({ tool: 'Note', arg: e.text.trim().slice(0, 300), status: 'ok' });
  }
  return rows.slice(-cap);
}

/** The reply of the turn that started at entry `from`: its last non-narration answer (never a thought chunk). */
export function replyOf(entries: Entry[], from: number): string {
  const said = entries.slice(from).filter((e): e is Extract<Entry, { kind: 'assistant' }> => e.kind === 'assistant' && !e.narration && !!e.text.trim());
  return said[said.length - 1]?.text.trim() ?? '';
}

/** A running tool, in a few words ('Read src/x.ts'). */
export function activityOf(entries: Entry[], from: number): string | undefined {
  for (const e of [...entries.slice(from)].reverse()) {
    if (e.kind !== 'tools') continue;
    const c = [...e.calls].reverse().find((x) => x.status === 'running');
    if (c) return `${c.label || c.name} ${c.arg ?? ''}`.trim();
  }
  return undefined;
}

/** May a seat use this tool on its own? Reads yes; read-only shell lines yes; anything that changes something no. */
export function seatMayUse(tool: string, input: Record<string, unknown>): boolean {
  if (/^(Read|Grep|Glob|LS|WebFetch|WebSearch|TodoWrite|Task|Agent|ToolSearch)$/.test(tool)) return true;
  if (/^(Bash|PowerShell)$/.test(tool)) return readOnlyCommand(String(input.command ?? ''));
  return false;
}

// ---------------------------------------------------------------- the room

export type SeatEngine = { engine: Engine; model?: string; accountId?: string };
export type CouncilOpts = {
  id: string;
  cwd: string;
  question: string;
  seats: SeatSpec[];
  rounds: number;
  pace?: CouncilPace;
  tone?: CouncilTone;
  /** A read-only engine for a seat, in the council's folder. */
  make: (seat: SeatSpec) => SeatEngine;
  /** The room changed (throttle in the caller). */
  onChange: () => void;
};

type Live = { seat: Seat; from: number; t0: number; react?: boolean };

/** One debate: its engines, its turns, the loop. dispose() ends every engine. */
export class CouncilRoom {
  readonly id: string;
  readonly cwd: string;
  readonly question: string;
  readonly seats: Seat[];
  readonly specs: Map<Seat, SeatSpec>;
  readonly rounds: number;
  round = 0;
  pace: CouncilPace;
  tone: CouncilTone;
  pausedReason?: PauseReason;
  status: CouncilStatus = 'running';
  turns: CouncilTurn[] = [];
  interjections: Interjection[] = [];
  verdict?: Verdict;
  verdictAsked = false;
  reactingTo?: number;
  error?: string;
  readonly startedAt = Date.now();
  private engines = new Map<Seat, SeatEngine>();
  private unsubs: (() => void)[] = [];
  private live = new Map<Seat, Live>();
  private errors = new Map<Seat, string>();
  /** Per seat: how many turns and interjections it has heard (what to tell it next). */
  private heardTurns = new Map<Seat, number>();
  private heardSaid = new Map<Seat, number>();
  /** Per seat: timestamp of the verdict it has already seen. */
  private heardVerdict = new Map<Seat, number>();
  private wake?: () => void;
  private stepOnce = false;
  private roundOrder?: Seat[];
  private disposed = false;
  private n = 0;

  constructor(private o: CouncilOpts) {
    this.id = o.id;
    this.cwd = o.cwd;
    this.question = o.question;
    this.seats = o.seats.map((s) => s.id);
    this.specs = new Map(o.seats.map((s) => [s.id, s]));
    this.rounds = Math.max(1, o.rounds);
    this.pace = o.pace ?? 'auto';
    this.tone = o.tone ?? 'floor';
  }

  /** Start the debate (resolves when the first verdict finishes). */
  async run(): Promise<void> {
    try {
      for (const s of this.seats) {
        const se = this.o.make(this.spec(s));
        se.engine.setPermissionMode('plan');
        this.engines.set(s, se);
        this.unsubs.push(se.engine.subscribe(() => this.guard(s)));
      }
      this.round = 1;
      this.change();
      // Round 1: blind, all at once.
      await Promise.all(this.seats.map((s) => this.turn(s, openingPrompt(this.question, this.spec(s), this.o.seats, this.rounds, this.tone))));
      for (const s of this.seats) this.heardTurns.set(s, 0);
      if (!this.over() && (this.pace === 'round' || this.pace === 'turn')) {
        this.pauseAuto('round');
        await this.gate();
      }
      for (let r = 2; r <= this.rounds && !this.over(); r++) {
        this.round = r;
        this.change();
        for (const s of speakingOrder(this.seats, r)) {
          if (this.over()) break;
          await this.gate();
          if (this.over()) break;
          await this.speak(s, r);
          if (this.stepOnce) {
            this.stepOnce = false;
            if (!this.over()) this.pauseAuto('turn');
          } else if (this.pace === 'turn' && !this.over()) {
            this.pauseAuto('turn');
          }
          if (allAgree(this.turns, this.seats.filter((x) => !this.errors.has(x)))) break;
        }
        if (allAgree(this.turns, this.seats.filter((x) => !this.errors.has(x)))) {
          if (!this.over() && this.pace !== 'auto' && this.status === 'running') this.pauseAuto(this.pace === 'turn' ? 'turn' : 'round');
          break;
        }
        if (!this.over() && this.pace === 'round') this.pauseAuto('round');
      }
      if (!this.over() && this.status === 'paused') await this.gate();
      if (this.disposed || this.status === 'stopped') return;
      await this.writeVerdict();
    } catch (e) {
      if (this.disposed) return;
      this.status = 'error';
      this.error = (e as Error).message;
      this.change();
    }
  }

  /** Your words: while debating, every seat hears them next; once done, reopens a live follow-up round. */
  interject(text: string): Promise<void> | undefined {
    const t = text.trim();
    if (!t || this.disposed || this.status === 'stopped' || this.status === 'error') return;
    const afterVerdict = this.status === 'done';
    const round = afterVerdict ? this.round + 1 : this.round;
    this.interjections.push({ id: ++this.n, text: t, at: Date.now(), round });
    this.change();
    if (afterVerdict) return this.followUp(t);
    return undefined;
  }
  setPace(pace: CouncilPace) {
    this.pace = pace;
    if (pace === 'auto' && this.status === 'paused' && this.pausedReason && this.pausedReason !== 'manual') {
      this.status = 'running';
      this.pausedReason = undefined;
      this.wake?.();
    }
    this.change();
  }
  setTone(tone: CouncilTone) {
    this.tone = tone;
    this.change();
  }
  pause(on: boolean) {
    if (this.status !== 'running' && this.status !== 'paused') return;
    this.stepOnce = false;
    this.status = on ? 'paused' : 'running';
    this.pausedReason = on ? 'manual' : undefined;
    if (!on) this.wake?.();
    this.change();
  }
  /** While paused: let one more turn run, then pause again. */
  step() {
    if (this.status !== 'paused') return;
    this.stepOnce = true;
    this.status = 'running';
    this.pausedReason = undefined;
    this.wake?.();
    this.change();
  }
  /** Ask for the verdict now (during debate: after the current turn; once done: revise the verdict). */
  askVerdict() {
    if (this.disposed || this.status === 'stopped' || this.status === 'verdict') return;
    if (this.status === 'done') {
      void this.writeVerdict();
      return;
    }
    this.verdictAsked = true;
    this.stepOnce = false;
    this.pausedReason = undefined;
    if (this.status === 'paused') this.status = 'running';
    this.wake?.();
    this.change();
  }
  stop() {
    if (this.status === 'done') return;
    this.status = 'stopped';
    this.stepOnce = false;
    this.pausedReason = undefined;
    for (const { engine } of this.engines.values()) engine.interrupt();
    this.wake?.();
    this.change();
  }
  dispose() {
    this.disposed = true;
    this.wake?.();
    for (const u of this.unsubs) u();
    for (const { engine } of this.engines.values()) engine.dispose();
    this.engines.clear();
  }

  /** The room for the window. */
  wire(): CouncilWire {
    return {
      id: this.id,
      cwd: this.cwd,
      question: this.question,
      rounds: this.rounds,
      round: this.round,
      pace: this.pace,
      tone: this.tone,
      pausedReason: this.status === 'paused' ? this.pausedReason : undefined,
      status: this.status,
      seats: this.seats.map((s) => this.seatWire(s)),
      turns: this.turns,
      interjections: this.interjections,
      points: pointsOf(this.turns, this.o.seats),
      verdict: this.verdict,
      verdictAsked: this.verdictAsked || undefined,
      reactingTo: this.reactingTo,
      error: this.error,
      startedAt: this.startedAt,
    };
  }

  /** The debate as a transcript (Continue on...: the verdict's session carries it). */
  entries(): Entry[] {
    const out: Entry[] = [{ kind: 'user', at: new Date(this.startedAt), text: `Council question: ${this.question}` } as Entry];
    for (const t of this.turns) out.push({ kind: 'assistant', at: new Date(t.at), text: [`${t.name} (round ${t.round}, ${t.stance}): ${t.headline}`, t.body, ...replyLines(t, '')].filter(Boolean).join('\n\n') } as Entry);
    for (const i of this.interjections) out.push({ kind: 'user', at: new Date(i.at), text: `Moderator: ${i.text}` } as Entry);
    if (this.verdict) out.push({ kind: 'assistant', at: new Date(this.verdict.at), text: verdictText(this.verdict) } as Entry);
    return out;
  }

  // ---- inside

  private spec(s: Seat): SeatSpec {
    return this.specs.get(s) ?? { id: s, agent: 'claude', name: s };
  }
  private stopped() {
    return this.disposed || this.status === 'stopped';
  }
  private over() {
    return this.stopped() || this.verdictAsked;
  }
  private change() {
    if (!this.disposed) this.o.onChange();
  }
  private pauseAuto(why: 'round' | 'turn') {
    if (this.over() || this.status !== 'running') return;
    this.status = 'paused';
    this.pausedReason = why;
    this.change();
  }
  /** Wait while paused (Resume or Next turn wakes it). */
  private async gate() {
    while (this.status === 'paused' && !this.disposed && !this.verdictAsked) {
      await new Promise<void>((res) => (this.wake = res));
      this.wake = undefined;
    }
  }

  /** Post-verdict follow-up: put any seat named at the start of the message first. */
  private followUpOrder(liveSeats: Seat[], text: string): Seat[] {
    const lead = text.trim().replace(/^@/, '').toLowerCase();
    const first = liveSeats.find((s) => {
      const n = this.spec(s).name.toLowerCase();
      return lead.startsWith(n) && (lead.length === n.length || /[\s,:;!?]/.test(lead[n.length]));
    });
    return first ? [first, ...liveSeats.filter((x) => x !== first)] : speakingOrder(liveSeats, this.round);
  }

  /** Keep talking after the verdict: one live round with the same warm engines, then back to done (or revised verdict). */
  private async followUp(text: string): Promise<void> {
    const liveSeats = this.seats.filter((s) => !this.errors.has(s) && this.engines.has(s));
    if (!liveSeats.length) return;
    this.verdictAsked = false;
    this.pausedReason = undefined;
    this.round++;
    this.status = 'running';
    this.change();
    this.roundOrder = this.followUpOrder(liveSeats, text);
    try {
      for (const s of this.roundOrder) {
        if (this.over()) break;
        await this.gate();
        if (this.over()) break;
        await this.speak(s, this.round, true);
        if (this.stepOnce) {
          this.stepOnce = false;
          if (!this.over()) this.pauseAuto('turn');
        } else if (this.pace === 'turn' && !this.over()) {
          this.pauseAuto('turn');
        }
      }
      if (this.stopped()) return;
      if (this.verdictAsked) {
        await this.writeVerdict();
      } else {
        this.status = 'done';
        this.pausedReason = undefined;
        this.change();
      }
    } catch (e) {
      if (this.disposed) return;
      this.status = 'error';
      this.error = (e as Error).message;
      this.change();
    } finally {
      this.roundOrder = undefined;
    }
  }

  private seatWire(s: Seat): SeatWire {
    const se = this.engines.get(s);
    const mine = this.turns.filter((t) => t.seat === s);
    const last = mine[mine.length - 1];
    const lv = this.live.get(s);
    const reads = mine.reduce((n, t) => n + t.trace.filter((r) => r.tool !== 'Note').length, 0);
    let state: SeatState;
    let activity: string | undefined;
    let live: SeatWire['live'];
    if (this.errors.has(s)) state = 'error';
    else if (lv?.react) state = 'reacting';
    else if (lv && se) {
      state = this.round === 1 ? 'reading' : 'talking';
      activity = activityOf(se.engine.state.entries, lv.from);
      const said = replyOf(se.engine.state.entries, lv.from);
      if (said) live = parseTurn(said);
    } else if (this.status === 'done' || this.status === 'verdict') state = last?.agreed ? 'agreed' : 'listening';
    else if (this.round >= 2 && this.nextUp() === s) state = 'up-next';
    else if (last?.agreed) state = 'agreed';
    else state = last ? 'listening' : 'waiting';
    return { seat: s, agent: this.spec(s).agent, name: this.spec(s).name, model: se?.engine.state.model || se?.model, accountId: se?.accountId, state, activity, live, reads: reads + (lv && se ? traceOf(se.engine.state.entries, lv.from).length : 0), ms: last?.ms };
  }

  /** The seat after the one talking now (round 2+). */
  private nextUp(): Seat | undefined {
    const order = this.roundOrder ?? speakingOrder(this.seats, this.round);
    const talking = [...this.live.values()].find((l) => !l.react)?.seat ?? (this.reactingTo !== undefined ? this.turns.find((t) => t.id === this.reactingTo)?.seat : undefined);
    if (!talking) {
      const spoke = new Set(this.turns.filter((t) => t.round === this.round).map((t) => t.seat));
      return order.find((x) => !spoke.has(x));
    }
    const i = order.indexOf(talking);
    return order[i + 1] ?? (this.round < this.rounds ? speakingOrder(this.seats, this.round + 1)[0] : undefined);
  }

  /** What this seat has not heard yet, then marks it heard. */
  private news(s: Seat): { heard: CouncilTurn[]; said: Interjection[] } {
    const ht = this.heardTurns.get(s) ?? 0;
    const hs = this.heardSaid.get(s) ?? 0;
    // Its own turns too: turnPrompt() passes on only the answers they drew.
    const heard = this.turns.slice(ht).filter((t) => !t.error);
    const said = this.interjections.slice(hs);
    this.heardTurns.set(s, this.turns.length);
    this.heardSaid.set(s, this.interjections.length);
    return { heard, said };
  }

  private async speak(s: Seat, r: number, followUp = false) {
    if (this.errors.has(s)) return;
    const { heard, said } = this.news(s);
    const unseenVerdict = followUp && this.verdict && this.heardVerdict.get(s) !== this.verdict.at ? this.verdict : undefined;
    if (unseenVerdict) this.heardVerdict.set(s, unseenVerdict.at);
    await this.turn(s, turnPrompt(this.spec(s), r, this.rounds, heard, said, { tone: this.tone, followUp, verdict: unseenVerdict }));
    const t = this.turns[this.turns.length - 1];
    // No answers once every seat agrees during the initial debate: the verdict comes next.
    if (t?.seat === s && !t.error && (followUp || !allAgree(this.turns, this.seats.filter((x) => !this.errors.has(x))))) await this.react(t);
  }

  /** The others may answer a turn, all at once, each in a line or two, or pass. */
  private async react(t: CouncilTurn) {
    const who = this.seats.filter((x) => x !== t.seat && !this.errors.has(x));
    if (!who.length || this.over()) return;
    t.reactions = [];
    this.reactingTo = t.id;
    this.change();
    await Promise.all(
      who.map(async (s) => {
        const { text, error, ms } = await this.ask(s, reactionPrompt(this.spec(s), t, this.tone), true);
        if (this.disposed) return;
        const p = text ? parseReaction(text) : { take: 'PASS' as Take, text: '' };
        t.reactions!.push({ seat: s, name: this.spec(s).name, agent: this.spec(s).agent, ...p, ms, at: Date.now(), ...(text || !error ? {} : { error }) });
        this.change();
      }),
    );
    // In seat order, so the thread does not depend on who answered first.
    t.reactions.sort((a, b) => this.seats.indexOf(a.seat) - this.seats.indexOf(b.seat));
    this.reactingTo = undefined;
    this.change();
  }

  private async writeVerdict() {
    const ok = this.seats.filter((s) => !this.errors.has(s));
    const by = ok.find((s) => this.spec(s).agent === 'claude') ?? ok[0];
    if (!by) {
      this.status = 'error';
      this.error = 'No seat could answer.';
      return this.change();
    }
    this.verdictAsked = false;
    this.pausedReason = undefined;
    this.status = 'verdict';
    this.change();
    const { heard, said } = this.news(by);
    const { text, error, ms } = await this.ask(by, verdictPrompt(heard.filter((t) => t.seat !== by || t.reactions?.length), said));
    if (this.disposed) return;
    this.verdict = { by, ...parseVerdict(text || error || ''), at: Date.now(), error: text ? undefined : error };
    this.heardVerdict.set(by, this.verdict.at);
    this.status = 'done';
    void ms;
    this.change();
  }

  /** One turn: prompt the seat, wait until it is idle, keep its words and trace. */
  private async turn(s: Seat, prompt: string) {
    const t0 = Date.now();
    let res = await this.ask(s, prompt);
    if (this.disposed) return;
    // ACP (Antigravity) ends a turn on a rejected tool call without replying: nudge once so it finishes with simpler reads.
    if (!res.text && !this.over() && res.trace.some((r) => r.status === 'denied' || /denied permission/i.test(r.out ?? ''))) {
      const retry = await this.ask(s, DENIED_NUDGE);
      if (this.disposed) return;
      res = { text: retry.text, error: retry.error ?? res.error, trace: [...res.trace, ...retry.trace].slice(-80), ms: res.ms + retry.ms };
    }
    const { text, error, trace, ms } = res;
    const p = parseTurn(text || '');
    this.turns.push({ id: ++this.n, seat: s, name: this.spec(s).name, agent: this.spec(s).agent, round: this.round, ...p, trace, ms: ms || Date.now() - t0, at: Date.now(), ...(text ? {} : { error: error ?? 'No answer came back.', headline: error ?? 'No answer came back.', body: '' }) });
    if (!text) this.errors.set(s, error ?? 'No answer came back.');
    this.change();
  }

  /** Send a prompt to a seat's engine and wait for the turn to end. */
  private ask(s: Seat, prompt: string, react = false): Promise<{ text: string; error?: string; trace: TraceRow[]; ms: number }> {
    const se = this.engines.get(s);
    if (!se) return Promise.resolve({ text: '', error: 'Not started', trace: [], ms: 0 });
    const e = se.engine;
    const from = e.state.entries.length;
    const t0 = Date.now();
    this.live.set(s, { seat: s, from, t0, react });
    this.change();
    return new Promise((resolve) => {
      let started = false;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        off();
        clearTimeout(timer);
        clearTimeout(noStart);
        this.live.delete(s);
        const entries = e.state.entries;
        const text = replyOf(entries, from);
        const err = [...entries.slice(from)].reverse().find((x) => x.kind === 'error') as { text?: string } | undefined;
        resolve({ text, error: text ? undefined : err?.text, trace: traceOf(entries, from), ms: Date.now() - t0 });
      };
      const off = e.subscribe(() => {
        if (e.state.busy) started = true;
        else if (started || e.state.entries.length > from + 1) finish();
        this.change();
      });
      const timer = setTimeout(() => (e.interrupt(), setTimeout(finish, 3000)), 15 * 60_000);
      // A send that never starts a turn (not signed in, process failed): give up after a while.
      const noStart = setTimeout(() => !started && !e.state.busy && finish(), 30_000);
      void e.send(prompt, { quiet: true }).then(
        () => {
          if (!e.state.busy && e.state.entries.length > from + 1) finish();
        },
        () => finish(),
      );
    });
  }

  /** Answer a seat's permission box: reads go ahead, anything else is refused; questions are declined. */
  private guard(s: Seat) {
    const se = this.engines.get(s);
    const p = se?.engine.state.pending;
    if (!se || !p) return;
    if (this.live.get(s)?.react) return se.engine.respond(p.id, { behavior: 'deny', message: 'Quick reply only: answer in one or two sentences with no tool calls, or reply REACT: PASS.' });
    if (p.tool === 'AskUserQuestion') return se.engine.respond(p.id, { behavior: 'deny', message: 'No questions in the council: decide yourself and say what you assumed.' });
    if (p.tool === 'ExitPlanMode') return se.engine.respond(p.id, { behavior: 'deny', message: 'Stay read-only: give your answer as your reply, in the format asked.' });
    if (seatMayUse(p.tool, p.input)) return se.engine.respond(p.id, { behavior: 'allow' });
    se.engine.respond(p.id, { behavior: 'deny', message: 'The council is read-only: change nothing. Argue from what you can read.' });
  }
}

/** The verdict as text (the council tool's answer, a session's first context). */
export function verdictText(v: Pick<Verdict, 'route' | 'body' | 'dissent'>): string {
  return [`Council verdict: ${v.route}`, v.body, v.dissent.length ? `Dissent:\n${v.dissent.map((d) => `- ${d}`).join('\n')}` : ''].filter(Boolean).join('\n\n');
}
