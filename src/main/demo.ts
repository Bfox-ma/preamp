/** Demo data for screenshots (seedDemo, demoAgentTicker): no Claude calls, no real files (docs/systems/demo-and-screenshots.md). */
import { seedGoals } from './goals';
import { demoRace } from './race';
import { AGY_ID } from './agyAccount';
import { type AgentItem, type Pending, Session, type SubAgent, type WorkflowRun } from '../core/session';
import { CODEX_ID } from './codexAccount';
import { addLane, base, DEMO_PROFILE, DEV, focusLane, GIT_ENV, isDir, lanes, push } from './index';
import type { SessionSummary } from './conversations';
import { recordTeamEvent } from './team';
import { cliTool, COUNCIL_TOOL, DRAFT_TOOL, foldOf, gitOps, pendingEditHunks, SHOW_CODE_TOOL, toolResult } from '../core/tools';
import type { Engine } from '../core/engine';
import { HANDOFF, statusLine } from '../core/wrapup';
import { AGENT_NAME, pointsOf, type Agent, type CouncilTurn, type Reaction, type CouncilWire, type Seat, type SeatWire, type Verdict } from '../core/council';
import { dirname, join } from 'node:path';
import { editHunkCache } from './conflicts';
import { seedServer } from './devservers';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

/** The wire push, for seedDemo (whose own push adds demo entries). */
const pushWire = () => push();
/** What the Atlas demo session changed, against its last commit: [path, lines added, lines removed]. */
const ATLAS_DIFF: [string, number, number][] = [
  ['src/checkout/CartSummary.tsx', 48, 12],
  ['src/checkout/useCart.ts', 31, 9],
  ['src/checkout/ShippingForm.tsx', 22, 8],
  ['src/api/orders.ts', 15, 5],
  ['tests/checkout.test.ts', 8, 0],
  ['src/styles/checkout.css', 4, 0],
];
/** Closed conversations: [minutes since the last turn, folder or '' for none, title, code point of the emoji it opens with]. */
const PAST: [number, string, string, number?][] = [
  [130, 'acme-reach', 'Launch email wording', 0x1f4dd],
  [310, 'acme-harbor', 'Story card spacing'],
  [1_900, 'acme-qsr', 'Price tier mapping'],
  [2_900, 'acme-lp', 'Void rules by register', 0x1f50d],
  [5_800, 'acme-reach', 'Campaign calendar view'],
  [7_300, 'acme-lp', 'Loss report export'],
  [8_700, 'acme-qsr', 'Kitchen timer drift', 0x23f1],
  [8_900, 'acme-lp', 'End of day event feed'],
  [11_600, '', 'Which charting library'],
  [13_100, 'acme-reach', 'Opt-out copy review'],
  [17_400, 'acme-lp', 'Seed the demo store'],
  [18_900, 'acme-harbor', 'Tide table import', 0x1f30a],
  [20_200, 'acme-reach', 'Inbox grouping by store'],
  [21_800, 'acme-qsr', 'Combo pricing rounding'],
  [24_500, 'acme-lp', 'Register filter bug'],
  [27_000, '', 'Rename photos by date'],
];
let demoPast: SessionSummary[] = [];
/** What listSessions and pastConversations answer in a demo run, which never reads this PC's conversations. */
export const demoConversations = (cwd?: string) => demoPast.filter((x) => cwd === undefined || x.cwd === cwd);
/** Reopening one of them: a short transcript, as there is no file behind it. */
export function reopenDemo(x: SessionSummary, agent: { engine?: 'codex' | 'antigravity'; accountId?: string }): string {
  const l = addLane(x.cwd ?? DEV, { name: x.title, ...agent });
  const { id } = x;
  const s = l.session.state;
  s.entries.push(
    { kind: 'user', id: 1, at: new Date(x.modified - 60_000), text: 'Where did we leave this?', uuid: `${id}-u` },
    { kind: 'assistant', id: 2, at: new Date(x.modified), text: 'The change is in and the check passes. What is left is a second look at the wording.' },
  );
  l.session.state = { ...s, sessionId: id, model: 'claude-opus-5-5' };
  l.finishedAt = x.modified;
  return l.id;
}

export function seedDemo() {
  const at = (minAgo: number) => new Date(Date.now() - minAgo * 60_000);
  const made = new Set<string>();
  /** A demo project that isn't on this machine gets a small stand-in folder in the throwaway profile, so the rail's file tree has something to show. */
  const standIn = (cwd: string): string => {
    if (cwd === DEV || isDir(cwd) || !DEMO_PROFILE) return cwd;
    const dir = join(DEMO_PROFILE, 'demo', base(cwd));
    // Once: git runs in sync, and with a dozen sessions in a few folders shots.sh ran into its time limit.
    if (made.has(dir)) return dir;
    made.add(dir);
    const files: Record<string, string> = {
      'README.md': `# ${base(cwd)}\n\nDemo project.\n`,
      'package.json': `{\n  "name": "${base(cwd)}",\n  "private": true,\n  "scripts": { "dev": "vite", "build": "vite build" }\n}\n`,
      'tsconfig.json': '{\n  "compilerOptions": { "strict": true, "jsx": "react-jsx" }\n}\n',
      'src/main.tsx': "import { createRoot } from 'react-dom/client';\nimport { App } from './App';\n\ncreateRoot(document.getElementById('root')!).render(<App />);\n",
      'src/App.tsx': "export function App() {\n  return <main />;\n}\n",
      'src/reach/hero.copy.ts': "// Phase 2 hero copy for Summit.\nexport const heroCopy = {\n  eyebrow: 'Reach',\n  title: 'Every customer, one dashboard',\n  body: 'Plan, send and measure every campaign in one place.',\n  cta: 'Start a campaign',\n  footnote: 'Texts go out from your own number; replies land in the Inbox tab, grouped by customer and store.',\n};\n\nexport const proofPoints = [\n  'Texts land from your store number',\n  'One inbox for every location',\n  'Opt-outs handled for you',\n];\n\nexport const emptyState = {\n  title: 'Your first text is one tap away.',\n  action: 'Send first text',\n};\n",
      'src/reach/index.ts': "export { heroCopy } from './hero.copy';\n",
      'src/reach/Hero.tsx': "import { heroCopy } from './hero.copy';\n\nexport function Hero() {\n  return <h1>{heroCopy.title}</h1>;\n}\n",
    };
    // The Reach demo's last commit has the older copy, so Changes and the change gutter have a real diff to show.
    const head: Record<string, string> = {
      ...files,
      'src/reach/hero.copy.ts': files['src/reach/hero.copy.ts']
        .replace("  title: 'Every customer, one dashboard',\n  body: 'Plan, send and measure every campaign in one place.',\n", "  title: 'Reach every customer, every campaign, from one simple dashboard',\n")
        .replace("  title: 'Your first text is one tap away.',\n  action: 'Send first text',\n", "  title: 'Launch your first campaign blast',\n  action: 'Start sending',\n"),
    };
    if (base(cwd) === 'acme-atlas')
      for (const [path, add, del] of ATLAS_DIFF) {
        const text = (what: string, n: number) => Array.from({ length: n }, (_, i) => `// ${what} ${i + 1}\n`).join('');
        head[path] = text('kept', 20) + text('before', del);
        files[path] = text('kept', 20) + text('after', add);
      }
    const write = (set: Record<string, string>) => {
      for (const [rel, text] of Object.entries(set)) {
        mkdirSync(dirname(join(dir, rel)), { recursive: true });
        writeFileSync(join(dir, rel), text);
      }
    };
    write(head);
    if (['acme-reach', 'acme-atlas'].includes(base(cwd)))
      try {
        const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid', ...args], { cwd: dir, env: GIT_ENV, windowsHide: true, stdio: 'ignore' });
        git('init', '-q');
        git('add', '-A');
        git('commit', '-q', '-m', 'demo');
      } catch {
        // No git: the demo shows 'Not in a git repo'.
      }
    write(files);
    return dir;
  };
  demoPast = PAST.map(([mins, folder, title, emoji], i) => ({
    id: `demo-past-${i}`,
    title: emoji ? `${String.fromCodePoint(emoji)} ${title}` : title,
    modified: Date.now() - mins * 60_000,
    cwd: folder ? standIn(`C:\\Dev\\${folder}`) : DEV,
    ...(emoji ? { custom: true, swatch: String.fromCodePoint(emoji) } : {}),
  }));
  const mk = (where: string, name: string, seed: string, fill: (s: Engine) => void, busySince?: number, engine?: 'codex' | 'antigravity') => {
    const cwd = standIn(where);
    const l = addLane(isDir(cwd) ? cwd : DEV, { autoName: name, focus: false, seed, engine });
    const s = l.session;
    fill(s);
    if (busySince !== undefined) {
      s.state.busy = true;
      s.state.startedAt = Date.now() - busySince * 1000;
    }
    l.ports = cwd.includes('acme-lp') ? [{ port: 8004, name: 'python' }, { port: 5173, name: 'node' }] : [];
    if (cwd !== DEV) {
      l.meta.root = cwd; // demo folders needn't exist
      l.meta.branch = { 'acme-reach': 'feature/reach', 'acme-lp': 'feature/loss-prevention-report', 'acme-harbor': 'feature/harbor-story-reports', 'acme-qsr': 'feature/qsr-demo', 'acme-atlas': 'feature/checkout', 'acme-notes': 'main' }[base(cwd)];
    }
    s.state = { ...s.state };
    return l;
  };
  type E = Session['state']['entries'][number];
  const push = (s: Engine, e: E) => s.state.entries.push({ ...e, id: s.state.entries.length + 1 } as E);
  type Call = Extract<E, { kind: 'tools' }>['calls'][number];
  let callId = 0;
  /** A demo tool call as the CLI names it, with what it printed (no result = still running). */
  const call = (name: string, summary: string, label: string, arg: string, result?: Call['result']): Call => {
    // The input a real call would have had, so the demo groups the way a live transcript does.
    const input: Record<string, unknown> = /^(Bash|PowerShell)$/.test(name) ? { command: summary } : /^(Read|Edit|Write)$/.test(name) ? { file_path: arg } : /^(Grep|Glob)$/.test(name) ? { pattern: summary } : {};
    const fold = foldOf(name, input);
    // A plausible duration for the row's readout (ADR 0026), by kind.
    const ms = result ? ({ Read: 100, Grep: 300, Glob: 200, Edit: 400, Write: 300, Bash: 4200 } as Record<string, number>)[name] : undefined;
    return { id: `t${callId++}`, name, summary, at: at(3), status: result ? 'ok' : 'running', label, arg, result, ...(fold ? { fold } : {}), ...(ms ? { ms } : {}) };
  };

  const reach = mk('C:\\Dev\\acme-reach', 'Reach phase 2 copy', 'k3x9a1', (s) => {
    push(s, { kind: 'user', at: at(31), text: 'Rewrite the phase 2 hero copy for Summit, keep it under 12 words', uuid: 'u1' });
    push(s, {
      kind: 'tools',
      at: at(31),
      calls: [
        call('Read', 'hero.copy.ts', 'Read', 'src/reach/hero.copy.ts', { summary: 'Read 48 lines' }),
        call('Edit', 'hero.copy.ts', 'Update', 'src/reach/hero.copy.ts', {
          summary: 'Added 2 lines, removed 1 line',
          hunks: [
            {
              oldStart: 12,
              newStart: 12,
              lines: [
                " export const heroCopy = {",
                "-  title: 'Reach every customer, every campaign, from one simple dashboard',",
                "+  title: 'Your crew, on one screen.',",
                "+  subtitle: 'Reach every customer from one simple dashboard.',",
                "   cta: 'Get started',",
              ],
            },
          ],
        }),
      ],
    });
    push(s, { kind: 'assistant', at: at(30), text: 'Cut the hero to **"Your crew, on one screen."** and moved the long line into the subhead.' });
    push(s, { kind: 'turn', at: at(30), text: '9s' });
    push(s, { kind: 'user', at: at(18), text: 'Tighten the phase 2 empty-state copy in ReachOnboarding and make the CTA say "Send first text". Summit wants it to sound less like Textly.', uuid: 'u2' });
    push(s, { kind: 'info', at: at(18), text: 'Loaded CLAUDE.md', tone: 'attach', bold: ['CLAUDE.md'] });
    push(s, {
      kind: 'tools',
      at: at(18),
      calls: [
        call('Grep', 'campaign blast', 'Search', 'pattern: "campaign blast", path: "src/reach"', {
          summary: 'Found 2 files',
          body: ['src/reach/ReachOnboarding.tsx', 'src/reach/SettingsBlurb.tsx'],
          total: 2,
          show: 0,
        }),
        { ...call('Read', 'ReachOnboarding.tsx', 'Read', 'src/reach/ReachOnboarding.tsx', { summary: 'Read 212 lines' }), ctx: 31_200 },
        { ...call('Read', 'SettingsBlurb.tsx', 'Read', 'src/reach/SettingsBlurb.tsx', { summary: 'Read 64 lines' }), ctx: 4_100, reread: 12 },
        call('Bash', 'npm run lint -- src/reach', 'Bash', 'npm run lint -- src/reach', {
          body: ['> reach@2.4.0 lint', '> eslint src/reach', '', 'src/reach/SettingsBlurb.tsx', "  14:7  warning  'blurb' is assigned a value but never used", '', '1 problem (0 errors, 1 warning)'],
          total: 7,
          show: 3,
        }),
        call('Bash', 'npm run build', 'Bash', 'npm run build', {
          body: [
            '> reach@2.4.0 build',
            '> vite build',
            'vite v6.2.0 building for production... (!) Some chunks are larger than 500 kB after minification. Consider: using dynamic import() to code-split the application, or use build.rollupOptions.output.manualChunks to improve chunking: https://rollupjs.org/configuration-options/#output-manualchunks',
            'dist/assets/index-4f2a9c1e.js   912.44 kB | gzip: 281.02 kB',
            'built in 6.41s',
          ],
          total: 5,
          show: 3,
        }),
      ],
    });
    push(s, {
      kind: 'assistant',
      at: at(17),
      text: '### Two changes in the empty state\n\n- Headline drops "campaign blast" for **"Your first text is one tap away."**\n- The CTA label moves to `Send first text` and keeps the same handler.\n\n```tsx\n// src/reach/ReachOnboarding.tsx\n<Button variant="primary" onClick={startFirstSend}>\n  Send first text\n</Button>\n```',
    });
    s.state.touched = [join(s.cwd, 'src', 'reach', 'hero.copy.ts')];
    s.state.limits = { five_hour: { pct: 42, resetsAt: Math.floor(Date.now() / 1000) + 7200 }, seven_day: { pct: 61, resetsAt: Math.floor(Date.now() / 1000) + 300000 } };
    s.state.model = 'claude-opus-5-5';
    s.state.sessionId = 'demo-reach';
    s.state.ctxTokens = 380_000;
  });
  // A pending edit on the Reach lane (answers are ignored in demo).
  const rs = reach.session;
  rs.state.busy = true;
  rs.state.startedAt = Date.now() - 41_000;
  rs.state.pending = {
    id: 1,
    tool: 'Edit',
    summary: 'ReachOnboarding.tsx',
    input: {
      file_path: 'C:\\Dev\\acme-reach\\src\\reach\\ReachOnboarding.tsx',
      old_string: '<h2>Launch your first campaign blast</h2>\n  Start sending',
      new_string: '<h2>Your first text is one tap away.</h2>\n  Send first text',
    },
    toolUseId: 'demo-edit',
    respond: () => {},
    answer: () => {},
  };
  rs.state.waiting = 0;
  // The demo file isn't on disk: give the box the hunks a real file would.
  editHunkCache.set(
    rs.state.pending,
    pendingEditHunks(
      [...Array.from({ length: 37 }, (_, i) => `// line ${i + 1}`), 'export function EmptyState() {', '  return (', '    <p className="empty">', '      <h2>Launch your first campaign blast</h2>', '  Start sending', '    </p>', '  );', '}'].join('\n'),
      [{ old: String(rs.state.pending.input.old_string), new: String(rs.state.pending.input.new_string) }],
    ),
  );
  rs.state.entries.push({
    kind: 'tools',
    at: at(1),
    id: rs.state.entries.length + 1,
    calls: [{ ...call('Edit', 'ReachOnboarding.tsx', 'Update', 'src/reach/ReachOnboarding.tsx'), id: 'demo-edit' }],
  });
  rs.state.turnTokens = 1840;

  const lp = mk('C:\\Dev\\acme-lp', 'LP void report fix', 'p7q2m4', (s) => {
    push(s, { kind: 'user', at: at(3), text: 'after-close voids are flagging too early. use the register EOD event, not ring-out time', uuid: 'u3' });
    push(s, {
      kind: 'tools',
      at: at(2),
      calls: [
        call('Grep', 'ring_out', 'Search', 'pattern: "ring_out"', {
          summary: 'Found 6 lines',
          body: ['backend/app/reports/loss_prevention.py:88:    after_close = void.ring_out > store.close_at', 'backend/app/reports/void_events.py:31:    ring_out: datetime'],
          total: 6,
          show: 0,
        }),
        call('Read', 'void_events.py', 'Read', 'backend/app/reports/void_events.py', { summary: 'Read 97 lines' }),
        call('Edit', 'loss_prevention.py', 'Update', 'backend/app/reports/loss_prevention.py'),
      ],
    });
    s.state.turnTokens = 3200;
    s.state.touched = ['C:\\Dev\\acme-lp\\backend\\app\\reports\\loss_prevention.py'];
    // Two sub-agents this turn: a general-purpose one that finished, an Explore one still working.
    const sec = (n: number) => Date.now() - n * 1000;
    const item = (c: Call): AgentItem => ({ kind: 'call', call: c });
    const done: SubAgent = {
      id: 'demo-agent-gp',
      name: 'general-purpose',
      description: 'Check the EOD event feed per register',
      prompt: 'Find how register end-of-day (EOD) events reach the backend for the loss prevention report. Report the table, the timestamp column and its time zone, and whether every register sends one. Do not edit anything.',
      startedAt: sec(120),
      endedAt: sec(10),
      status: 'done',
      tokens: 30_400,
      toolUses: 6,
      log: [
        item(call('Grep', 'eod_event', 'Search', 'pattern: "eod_event", path: "backend"', { summary: 'Found 3 files', body: ['backend/app/feeds/register_feed.py', 'backend/app/models/register.py', 'backend/tests/test_feed.py'], total: 3, show: 0 })),
        item(call('Read', 'register_feed.py', 'Read', 'backend/app/feeds/register_feed.py', { summary: 'Read 141 lines' })),
        item(call('Read', 'register.py', 'Read', 'backend/app/models/register.py', { summary: 'Read 58 lines' })),
        { kind: 'text', at: at(1), text: 'Every register posts an `eod_event` row with `closed_at` in store-local time; two test stores never send one.' },
      ],
      dropped: 0,
      rev: 1,
    };
    const running: SubAgent = {
      id: 'demo-agent-explore',
      name: 'Explore',
      description: 'Find where voids are flagged',
      prompt: 'Find every place the loss prevention report decides a void is "after close". List file:line for each, what time it compares against, and whether it is UTC or store-local. Quick search, no edits.',
      startedAt: sec(34),
      status: 'running',
      tokens: 12_100,
      toolUses: 5,
      lastTool: 'Reading loss_prevention.py',
      log: [
        item(call('Grep', 'after_close', 'Search', 'pattern: "after_close", path: "backend/app/reports"', { summary: 'Found 2 files', body: ['backend/app/reports/loss_prevention.py', 'backend/app/reports/void_events.py'], total: 2, show: 0 })),
        item(call('Read', 'void_events.py', 'Read', 'backend/app/reports/void_events.py', { summary: 'Read 97 lines' })),
        item(call('Grep', 'void_date', 'Search', 'pattern: "void_date"', { summary: 'Found 4 lines', body: ['backend/app/reports/void_events.py:31:    void_date: datetime  # UTC'], total: 4, show: 0 })),
        { kind: 'text', at: at(0), text: 'void_date is stored in UTC; the after-close check compares it to ring_out, which is store-local.' },
        item(call('Glob', '**/close*.py', 'Search', 'pattern: "**/close*.py"', { summary: 'Found 1 file', body: ['backend/app/reports/close_times.py'], total: 1, show: 0 })),
        item(call('Read', 'loss_prevention.py', 'Read', 'backend/app/reports/loss_prevention.py')),
      ],
      dropped: 0,
      rev: 1,
    };
    s.state.agents = [done, running];
    const tools = s.state.entries.find((e) => e.kind === 'tools');
    if (tools && tools.kind === 'tools') {
      tools.calls.splice(
        2,
        0,
        { ...call('Task', 'Check the EOD event feed per register', 'Task', 'Check the EOD event feed per register', { summary: 'Done (6 tool uses · 30.4k tokens · 1m 12s)' }), id: done.id },
        { ...call('Task', 'Find where voids are flagged', 'Explore', 'Find where voids are flagged'), id: running.id },
      );
    }
  }, 134);
  const harbor = mk('C:\\Dev\\acme-harbor', 'Harbor drill-ins', 'z8w1c5', (s) => {
    push(s, { kind: 'user', at: at(1), text: 'port the QSR story card to the Harbor drill-ins', uuid: 'u4' });
    s.state.touched = ['C:\\Dev\\acme-harbor\\frontend\\src\\app\\reports\\story_card.tsx'];
  }, 48);
  const qsr = mk('C:\\Dev\\acme-qsr', 'QSR demo polish', 'r2t6y0', (s) => {
    push(s, { kind: 'user', at: at(9), text: 'make the 7 Brew drill-in match the Lunch one', uuid: 'u5' });
    s.state.agents = [
      {
        id: 'demo-agent-qsr',
        name: 'Explore',
        description: 'Compare the two drill-in layouts',
        prompt: 'Compare the Lunch and 7 Brew drill-in pages and list every layout difference. No edits.',
        startedAt: Date.now() - 8 * 60_000,
        endedAt: Date.now() - 7 * 60_000,
        status: 'done',
        tokens: 18_700,
        toolUses: 9,
        log: [],
        dropped: 0,
        rev: 1,
      },
    ];
    push(s, {
      kind: 'tools',
      at: at(8),
      calls: [{ ...call('Task', 'Compare the two drill-in layouts', 'Explore', 'Compare the two drill-in layouts', { summary: 'Done (9 tool uses · 18.7k tokens · 1m 2s)' }), id: 'demo-agent-qsr' }],
    });
    push(s, { kind: 'assistant', at: at(5), text: 'Done: both groups now use the shared story card.' });
    s.state.touched = ['C:\\Dev\\acme-harbor\\frontend\\src\\app\\reports\\story_card.tsx'];
  });
  qsr.unseen = true;
  qsr.finishedAt = Date.now() - 4 * 60_000;
  harbor.trust = [{ file: 'C:\\Dev\\acme-harbor\\CLAUDE.md', count: 2, kinds: ['zero-width'] }];
  harbor.color = '#4682b4'; // picked tab colours (Steel Blue, Dark Orange), so screenshots show the stripe
  qsr.color = '#ff8c00';
  // Chat renderers (ADR 0027): one reply with every pattern the chat draws as a control, for screenshots.
  mk('C:\\Dev\\Personal\\quill', 'Chat renderers demo', 'r3nd3r', (s) => {
    push(s, { kind: 'user', at: at(3), text: 'show me every renderer', uuid: 'rd1' });
    // The visual ones (VisualRenderers.tsx, MermaidRack.tsx) in a first reply.
    s.state.touched = ['C:\\Dev\\Personal\\quill\\src\\renderer\\src\\Rich.tsx'];
    push(s, {
      kind: 'assistant',
      at: at(3),
      text: [
        'How a block becomes a rack:',
        '',
        '```mermaid',
        'flowchart LR',
        '  A[Reply] --> B{Fence}',
        '  B -->|mermaid| C[Diagram]',
        '  B -->|svg| D[Picture]',
        '  B -->|json| E[Tree]',
        '```',
        '',
        '```',
        'quill/',
        '├── src/',
        '│   ├── core/',
        '│   │   └── renderers.ts    # what each one recognises',
        '│   └── renderer/src/',
        '│       ├── Rich.tsx',
        '│       └── VisualRenderers.tsx',
        '└── package.json',
        '```',
        '',
        '```svg',
        '<svg viewBox="0 0 160 60"><path d="M4 44 L34 20 L64 32 L94 10 L124 26 L156 6" fill="none" stroke="#c2c2c2" stroke-width="3"/></svg>',
        '```',
        '',
        '```json',
        JSON.stringify({ data: { items: [{ id: 'a1', name: 'Harbor', stores: 24, active: true }, { id: 'p7', name: 'Summit', stores: 41, active: false }], next: null }, ms: 38 }, null, 2),
        '```',
        '',
        '```http',
        'POST http://localhost:8000/api/segments',
        'Content-Type: application/json',
        '',
        '{"name": "Due this week"}',
        '```',
        '',
        '| Step | Time | Size |',
        '|---|---|---|',
        '| Parse | 120ms | 48 KB |',
        '| Draw | 1.4s | 1.2 MB |',
        '| Paint | 16ms | 310 KB |',
      ].join('\n'),
    });
    push(s, { kind: 'user', at: at(2), text: 'and the ones from before', uuid: 'rd2' });
    push(s, {
      kind: 'assistant',
      at: at(2),
      text: [
        'Committed it as acb920b and the docs in 1c0c4ef; #3967 is open and #3542 merged.',
        '',
        'Run the check once the limit resets:',
        '',
        '```powershell',
        'npx tsx scripts/check-crons.ts',
        '```',
        '',
        'The hide timer lives in `src/renderer/src/App.tsx:120`. Use #9fe6da for working and #ff8166 for needs you; the reset is at 1:00 pm.',
        '',
        '- [x] Build the record column',
        '- [x] Wire the Haiku pass',
        '- [ ] Read this conversation backfill',
        '- [ ] Docs and commit',
        '',
        '| Session | Share | Cost |',
        '|---|---|---|',
        '| Harbor drill-ins | 22.5% | $15.20 |',
        '| Preamp sluggishness fix | 14.2% | $9.80 |',
        '| QSR demo polish | 8.8% | $5.90 |',
        '',
        'Open it here: http://localhost:5173',
        '',
        '```choices',
        'Usage view? | Timeline | Ledger | Both',
        'Share of usage? | Estimate | Exact only',
        'Keep history? | 30 days | Forever',
        '```',
      ].join('\n'),
    });
  });
  // Live follow: a conversation the terminal CLI is still writing, streamed in read-only.
  const followed = mk('C:\\Dev\\acme-qsr', 'Lunch menu sync', 'f4m7q2', (s) => {
    push(s, { kind: 'user', at: at(6), text: 'why does the Lunch menu sync skip the breakfast items on Sundays?', uuid: 'f1' });
    push(s, {
      kind: 'tools',
      at: at(6),
      calls: [
        call('Grep', 'breakfast', 'Search', 'pattern: "breakfast", path: "backend/app/sync"', { summary: 'Found 3 files', body: ['backend/app/sync/menu.py', 'backend/app/sync/dayparts.py', 'backend/tests/test_menu.py'], total: 3, show: 0 }),
        call('Read', 'dayparts.py', 'Read', 'backend/app/sync/dayparts.py', { summary: 'Read 88 lines' }),
      ],
    });
    push(s, { kind: 'assistant', at: at(5), text: 'The daypart table ends breakfast at 10:30 on weekdays only; Sunday falls through to the lunch window.' });
    push(s, { kind: 'tools', at: at(1), calls: [call('Bash', 'pytest backend/tests/test_menu.py -q', 'Bash', 'pytest backend/tests/test_menu.py -q')] });
    s.state.sessionId = '6b1f0c2e-4d7a-4f3e-9a51-2c8e7d90b6a4';
    s.state.follow = { source: 'terminal', idle: false, waiting: false };
  }, 360);
  // A workflow run mid-flight (QUILL_VIEW=workflow focuses its session, workflow-run opens its run view): Critique done with one failure, Verify at work, Fix queued.
  const kb = mk('C:\\Dev\\acme-kb', 'KB layout pass', 'w7c2k5', (s) => {
    push(s, { kind: 'user', at: at(6), text: 'run critique-layout on the help center rework, verify every finding, then fix what survives', uuid: 'u1' });
    push(s, { kind: 'assistant', at: at(6), text: 'Reading the current layout first so the critics get the right files.' });
    push(s, {
      kind: 'tools',
      at: at(6),
      calls: [
        call('Read', 'HelpPage.tsx', 'Read', 'src/help/HelpPage.tsx', { summary: 'Read 214 lines' }),
        call('Grep', 'ArticleRail', 'Search', 'pattern: "ArticleRail", path: "src"', { summary: 'Found 3 files', body: ['src/help/HelpPage.tsx', 'src/help/ArticleRail.tsx', 'src/components/Rail.tsx'], total: 3, show: 0 }),
      ],
    });
    const wf = call('Workflow', 'critique-layout', 'Workflow', 'critique-layout', { summary: 'Running in the background · 3 phases · 9 agents' });
    wf.id = 'demo-workflow';
    push(s, { kind: 'tools', at: at(5), calls: [wf] });
    push(s, {
      kind: 'assistant',
      at: at(1),
      text: 'The workflow is running. Critique has finished; one critic (a11y-contrast) failed because axe is not installed in this repo, so contrast findings will be missing unless you want me to rerun it after adding the dev dependency. Verify is checking the other three critics\' findings now.',
    });
    push(s, { kind: 'turn', at: at(1), text: '1m 4s' });
    s.state.todos = [
      { content: 'Read help center layout', status: 'completed' },
      { content: 'Start critique-layout', status: 'completed' },
      { content: 'Wait for Verify', status: 'in_progress' },
      { content: 'Apply Fix phase edits', status: 'pending' },
      { content: 'Type-check and screenshot', status: 'pending' },
    ];
    const t0 = Date.now() - (4 * 60 + 12) * 1000;
    const ago = (sec: number) => Date.now() - sec * 1000;
    type WA = WorkflowRun['agents'][number];
    let n = 0;
    const agent = (phaseIndex: number, phase: string, label: string, state: WA['state'], o: Partial<WA> = {}): WA => ({
      run: 'wf_demo-critique',
      id: `demo-wf-${++n}`,
      index: n,
      name: phase,
      description: label,
      label,
      phase,
      phaseIndex,
      state,
      status: state === 'done' ? 'done' : state === 'failed' ? 'error' : state === 'stopped' ? 'interrupted' : 'running',
      prompt: `Critique the help center rework in C:\\Dev\\acme-kb for ${label.split(':')[1] ?? label}. Do NOT edit files. Return findings as JSON.`,
      model: 'claude-opus-5-5',
      startedAt: t0,
      queuedAt: t0,
      tokens: 0,
      toolUses: 0,
      attempt: 1,
      log: [],
      dropped: 0,
      rev: 1,
      ...o,
    });
    const agents: WA[] = [
      agent(1, 'Critique', 'critique:layout-density', 'done', { tokens: 61_200, toolUses: 14, endedAt: t0 + 82_000, lastActivityAt: t0 + 82_000, lastTool: 'StructuredOutput', result: '{"findings":[{"title":"Article rail and body compete at 1440px","severity":"high"}]}' }),
      agent(1, 'Critique', 'critique:copy-tone', 'done', { tokens: 48_900, toolUses: 9, endedAt: t0 + 70_000, lastActivityAt: t0 + 70_000, lastTool: 'StructuredOutput', result: '{"findings":[{"title":"Empty state says \\"Oops\\"","severity":"low"}]}' }),
      agent(1, 'Critique', 'critique:editor-data-safety', 'done', { tokens: 104_200, toolUses: 22, endedAt: t0 + 90_000, lastActivityAt: t0 + 90_000, lastTool: 'StructuredOutput', result: '{"findings":[{"title":"Unsaved article edits are dropped on route change","severity":"high"}]}' }),
      agent(1, 'Critique', 'critique:a11y-contrast', 'failed', { tokens: 22_300, toolUses: 4, endedAt: t0 + 31_000, lastActivityAt: t0 + 31_000, lastTool: 'Bash(npx axe src/help --exit)', error: 'Bash exited 1: axe is not installed in this repo (npx axe: command not found)' }),
      agent(2, 'Verify', 'verify:editor-data-safety', 'running', { startedAt: ago(52), tokens: 21_400, toolUses: 6, lastActivityAt: ago(4), lastTool: 'Read(src/help/HelpPage.tsx)' }),
      agent(2, 'Verify', 'verify:layout-density', 'running', { startedAt: ago(160), tokens: 14_000, toolUses: 5, lastActivityAt: ago(100), lastTool: 'Bash(npx tsc --noEmit)' }),
      agent(2, 'Verify', 'verify:copy-tone', 'running', { startedAt: ago(70), tokens: 9_800, toolUses: 3, lastActivityAt: ago(9), lastTool: 'Search(pattern: "Oops", path: "src/help")' }),
      agent(3, 'Fix', 'fix:editor', 'queued'),
      agent(3, 'Fix', 'fix:layout', 'queued'),
    ];
    for (const a of agents.filter((x) => x.state === 'queued')) {
      a.prompt = `Apply the verified ${a.label.split(':')[1]} findings in C:\\Dev\\acme-kb and commit locally.`;
      a.startedAt = Date.now();
    }
    // The agent view of the busy verifier has a few steps to show.
    const v = agents[4];
    v.log = [
      { kind: 'text', at: new Date(ago(50)), text: 'Checking the route-change finding against the editor state first.' },
      { kind: 'call', call: { id: 'demo-wf-c1', name: 'Grep', summary: 'useUnsaved', at: new Date(ago(40)), status: 'ok', label: 'Search', arg: 'pattern: "useUnsaved", path: "src/help"', result: { summary: 'Found 2 files' } } },
      { kind: 'call', call: { id: 'demo-wf-c2', name: 'Read', summary: 'ArticleBody.tsx', at: new Date(ago(25)), status: 'ok', label: 'Read', arg: 'src/help/ArticleBody.tsx', result: { summary: 'Read 132 lines' } } },
      { kind: 'call', call: { id: 'demo-wf-c3', name: 'Read', summary: 'HelpPage.tsx', at: new Date(ago(4)), status: 'running', label: 'Read', arg: 'src/help/HelpPage.tsx' } },
    ];
    const run: WorkflowRun = {
      id: 'wf_demo-critique',
      runId: 'wf_demo-critique',
      taskId: 'wdemo01',
      toolUseId: wf.id,
      name: 'critique-layout',
      description: 'Critique the help center rework, verify every finding, then fix what survives',
      status: 'running',
      startedAt: t0,
      phases: [{ title: 'Critique' }, { title: 'Verify' }, { title: 'Fix' }],
      agents,
      totalTokens: 412_600,
      toolUses: agents.reduce((sum, a) => sum + a.toolUses, 0),
      rev: 1,
    };
    s.state.workflows = [run];
  });
  kb.ports = [
    { port: 8016, name: 'python' },
    { port: 5195, name: 'node' },
  ];
  kb.meta.branch = 'feature/knowledge-base';
  mk(DEV, 'New session', 'b5n8v3', () => {});
  // Some titles as a user's hook writes them, the swatch first (ADR 0041); the rest have none.
  const marked = (l: { name?: string; autoName?: string }, emoji: number) => (l.name = `${String.fromCodePoint(emoji)} ${l.autoName}`);
  marked(reach, 0x1f4e6);
  marked(lp, 0x1f9fe);
  marked(harbor, 0x26f5);
  // Tab views: colour squares, as a hook that sorts sessions by client writes them.
  if (process.env.QUILL_VIEW?.startsWith('tabs')) {
    reach.name = `${String.fromCodePoint(0x1f7e5)} Northwind | Phase 2 copy`;
    qsr.name = `${String.fromCodePoint(0x1f7e9)} Contoso | Lunch drill-in`;
    kb.name = `${String.fromCodePoint(0x1f7ea)} Fabrikam | Layout pass`;
  }
  // Details views (ADR 0044): a session with a plan, agents, servers and a diff; details-done, that plan finished and
  // nothing running; details-quiet, a session with none of them.
  const finished = process.env.QUILL_VIEW === 'details-done';
  /** Focus mode and windows without the keyboard (ADR 0047); App deals these sessions out over the windows. */
  const windowsView = /^(focus|quiet|meters|wrapup|slash-grid|skills-grid)/.test(process.env.QUILL_VIEW ?? '');
  const details = !windowsView && !process.env.QUILL_VIEW?.startsWith('details-') ? undefined : process.env.QUILL_VIEW === 'details-quiet'
    ? mk('C:\\Dev\\acme-notes', 'Release notes wording', 'n4t6e2', (s) => {
        push(s, { kind: 'user', at: at(6), text: 'Is "ships with" or "comes with" better in the release notes?', uuid: 'dq1' });
        push(s, { kind: 'assistant', at: at(6), text: '"Comes with" reads plainer. Keep "ships" for the date a release goes out.' });
        push(s, { kind: 'turn', at: at(6), text: '4s' });
        Object.assign(s.state, { sessionId: 'demo-notes', model: 'claude-opus-5-5', ctxTokens: 24_000, totalTokens: 1_200 });
        s.state.limits = rs.state.limits;
      })
    : mk('C:\\Dev\\acme-atlas', 'Atlas checkout flow', 'a7l4s1', (s) => {
        push(s, { kind: 'user', at: at(14), text: 'Move checkout to the new cart, one step at a time. Keep a task list.', uuid: 'da1' });
        push(s, { kind: 'assistant', at: at(13), text: 'The cart hook and the summary are on the new shape. Two agents are checking what still reads the old one while I move the shipping form.' });
        push(s, { kind: 'tools', at: at(1), calls: [call('Edit', 'ShippingForm.tsx', 'Update', 'src/checkout/ShippingForm.tsx')] });
        const step = (id: number, subject: string, status: 'completed' | 'in_progress' | 'pending', activeForm?: string) => ({ id: String(id), subject, status: finished ? ('completed' as const) : status, activeForm });
        s.state.taskList = [
          step(1, 'Read the current checkout', 'completed'),
          step(2, 'Add the new cart hook', 'completed'),
          step(3, 'Move the cart summary', 'completed'),
          step(4, 'Move the shipping form', 'in_progress', 'Moving the shipping form to the new cart'),
          step(5, 'Send orders in the new shape', 'pending'),
          step(6, 'Update the checkout tests', 'pending'),
          step(7, 'Remove the old cart', 'pending'),
        ];
        const agent = (id: string, name: string, description: string, lastTool: string, secs: number, more: Partial<SubAgent> = {}): SubAgent => ({ id, name, description, prompt: description, startedAt: Date.now() - secs * 1000, status: 'running', tokens: 9_400, toolUses: 4, lastTool, log: [], dropped: 0, rev: 1, ...more });
        s.state.agents = finished ? [] : [
          agent('demo-atlas-1', 'Explore', 'Find what still reads the old cart', 'Searching for "legacyCart"', 96, { background: true }),
          agent('demo-atlas-2', 'general-purpose', 'Check the order API accepts the new shape', 'Reading orders.ts', 41),
          agent('demo-atlas-3', 'Plan', 'Order the migration steps', '', 700, { status: 'done', endedAt: Date.now() - 600_000 }),
        ];
        s.state.touched = ATLAS_DIFF.map(([path]) => join(s.cwd, ...path.split('/')));
        Object.assign(s.state, { sessionId: 'demo-atlas', model: 'claude-opus-5-5', ctxTokens: 460_000, totalTokens: 48_000, limits: rs.state.limits });
      }, finished ? undefined : 134);
  if (details && process.env.QUILL_VIEW !== 'details-quiet') marked(details, 0x1f9ed);
  if (details && !windowsView && !finished && process.env.QUILL_VIEW !== 'details-quiet') {
    const server = { laneId: details.id, folder: details.meta.cwd, startedAt: Date.now() - 22 * 60_000 };
    seedServer({ ...server, id: 'demo-atlas-web', name: 'web', command: 'npx vite --port 5173 --strictPort', port: 5173, status: 'running' }, ['VITE ready in 412 ms']);
    seedServer({ ...server, id: 'demo-atlas-api', name: 'api', command: 'node api.js', port: 8010, status: 'exited', code: 1 }, ['Listening on 8010', "Error: Cannot find module './orders'", '    at api.js:3:16']);
  }
  if (windowsView) {
    const said = (where: string, name: string, seed: string, pct: number, ask: string, rest: (s: Engine) => void) => mk(where, name, seed, (s) => {
      push(s, { kind: 'user', at: at(20), text: ask, uuid: `w-${seed}` });
      rest(s);
      Object.assign(s.state, { sessionId: `demo-${seed}`, model: 'claude-opus-5-5', ctxTokens: pct * 10_000, ctxMax: 1_000_000, limits: rs.state.limits });
    });
    const notes = said('C:\\Dev\\acme-notes', 'Release notes', 'n4t6e2', 86, 'Write the release notes for 2.4 from the merged work.', (s) => {
      push(s, { kind: 'assistant', at: at(18), text: 'The notes for **2.4** are in `docs/releases/2.4.md`: six features, nine fixes and one breaking change.\n\n- The export format change is first, with how to move to it\n- Two fixes have no issue number, so I left those out of the list\n\nRead the breaking change before you publish.' });
      push(s, { kind: 'turn', at: at(18), text: '2m 9s' });
      s.state.touched = [join(s.cwd, 'docs', 'releases', '2.4.md')];
    });
    notes.finishedAt = Date.now() - 18 * 60_000;
    const sync = said('C:\\Dev\\acme-sync', 'Order sync retries', 's8y2n3', 64, 'Retry failed order syncs three times, then park them.', (s) => {
      push(s, { kind: 'assistant', at: at(7), text: 'The retry queue is in. I was moving the parked orders to their own table.' });
      push(s, { kind: 'error', at: at(6), text: 'API error: 529 overloaded. The turn stopped before the parked orders were moved.' });
    });
    Object.assign(sync, { errored: true, finishedAt: Date.now() - 6 * 60_000 });
    // Sessions of the other AIs, as tabs beside Claude's (ADR 0048).
    if (/^(meters|wrapup)/.test(process.env.QUILL_VIEW ?? '')) {
      const other = (where: string, name: string, engine: 'codex' | 'antigravity', used: number, max: number, ask: string, reply: string) => {
        const l = mk(where, name, `m-${name}`, (s) => {
          push(s, { kind: 'user', at: at(16), text: ask, uuid: `m-${name}` });
          push(s, { kind: 'assistant', at: at(14), text: reply });
          push(s, { kind: 'turn', at: at(14), text: '1m 52s' });
          Object.assign(s.state, { sessionId: `demo-${name}`, model: engine === 'codex' ? 'gpt-6.2-sol' : 'Gemini 4 Neon', ctxTokens: used, ctxMax: max });
        }, undefined, engine);
        l.finishedAt = Date.now() - 14 * 60_000;
      };
      other('C:\\Dev\\acme-atlas', 'Checkout review', 'codex', 318_000, 475_000, 'Review the checkout move so far.', 'One thing to fix: the shipping form still sends the old address field. The rest reads the new cart.');
      other('C:\\Dev\\acme-sync', 'Import cleanup', 'codex', 100_000, 475_000, 'Drop the unused import paths.', 'Four unused paths are gone and the check passes.');
      other('C:\\Dev\\acme-reach', 'Layout notes', 'antigravity', 147_000, 1_048_576, 'Compare the two hero layouts.', 'The one-line hero leaves room for the proof points on a phone. The two-line one does not.');
    }
    // The wrap-up (ADR 0049): one queued behind its turn by a real press, one at its note (no agent runs here to write it).
    if (process.env.QUILL_VIEW?.startsWith('wrapup')) {
      details!.wrapup.press();
      push(notes.session, { kind: 'user', at: at(0), text: HANDOFF, uuid: 'w-handoff' });
      push(notes.session, { kind: 'assistant', at: at(0), text: '**Goal.** Release notes for 2.4 from the merged work.\n\n**Finished.** `docs/releases/2.4.md`: six features, nine fixes and the breaking change, with how to move to the new export format.', streaming: true });
      Object.assign(notes.session.state, { busy: true, startedAt: Date.now() - 12_000 });
      Object.defineProperty(notes.wrapup, 'wire', { value: { queued: false, line: statusLine({ phase: 'handoff', turn: 'demo' }) } });
      Object.defineProperty(notes.wrapup, 'allowed', { value: false });
    }
    harbor.session.state.trace.push({ at: at(0), name: 'Update', summary: 'src/app/reports/story_card.tsx' });
    Object.assign(reach, { pendingId: 1, waitingSince: Date.now() - 130_000 });
    if (process.env.QUILL_VIEW === 'quiet-marks') harbor.session.state.queue = ['Then run the drill-in tests', 'And compare it with the Lunch page'];
  }
  // Walkthrough: Claude's show_code steps over the stand-in Reach files, on step 2 of 3.
  const demoView = process.env.QUILL_VIEW;
  // Prompt views (slash, slash-pinned, slash-grid, skills, skills-grid, slash-hint, drop, paste, composer, composer-folded): the Reach prompt free
  // (working for composer), with a command list from every source.
  if (['slash', 'slash-pinned', 'slash-grid', 'skills', 'skills-grid', 'slash-hint', 'at', 'drop', 'paste', 'composer', 'composer-folded', 'rewind', 'trust', 'context', 'acct-menu'].includes(demoView ?? '')) {
    rs.state.pending = undefined;
    rs.state.busy = demoView === 'composer';
    const c = (name: string, description: string, builtin?: boolean, argumentHint = '') => ({ name, description, argumentHint, ...(builtin && { builtin: true }) });
    rs.state.commands = [
      c('compact', 'Clear conversation history but keep a summary in context. Optional: /compact [instructions for summarization]', true, '<optional custom summarization instructions>'),
      c('cost', 'Show the total cost and duration of the current session', true),
      c('commit-local', 'Commit staged work on this branch, never push (project)'),
      c('code-review', '(Code Review) Review the current diff for correctness bugs', false, '[low|medium|high] [target]'),
      c('mcp__linear__create-issue', 'Create a Linear issue from the conversation (MCP)'),
      c('critique-loop', 'Multi-lens critique, then a skeptical verifier (user)'),
      c('meeting-notes', 'Turn a transcript into decisions and next steps (user)'),
      c('plain-words', 'Rewrite a text so that anyone can follow it (user)', false, '[file]'),
      c('release-check', 'Go through the release list before a version ships (project)', false, '<version>'),
      c('seed-store', 'Fill the demo store with a week of orders (project)'),
      c('charts:palette', '(Charts) Pick chart colours that stay apart', false, '[file]'),
      c('charts:sketch', '(Charts) Draft a chart from a table'),
      c('nightly-audit', 'Check links, types and tests in one run (dynamic workflow)'),
      c('simplify', 'Look for code that can be shorter without changing what it does'),
      c('review', 'Review a pull request', true),
      c('security-review', 'Complete a security review of the pending changes on the current branch'),
    ];
  }
  // Trust view: the first-run trust question for the Reach folder, with a hook and an MCP server its settings switch on.
  if (demoView === 'trust')
    reach.trustNote = { dir: reach.meta.root, allow: ['Bash(npm test:*)'], hooks: ['PostToolUse: npx prettier --write'], mcp: ['linear'], files: [`${reach.meta.root}\\.claude\\settings.json`] };
  // Context view: /context printed at the end of the Reach session.
  if (demoView === 'context') {
    rs.state.entries = []; // the print alone, so it sits in view
    const cats: [string, number, string][] = [['System prompt', 3100, 'promptBorder'], ['System tools', 14600, 'inactive'], ['MCP tools', 2900, 'cyan_FOR_SUBAGENTS_ONLY'], ['Custom agents', 900, 'permission'], ['Memory files', 6200, 'claude'], ['Skills', 1800, 'warning'], ['Messages', 61400, 'purple_FOR_SUBAGENTS_ONLY']];
    const used = cats.reduce((n, c) => n + c[1], 0);
    const max = 200000, bufN = 33000;
    const categories = [...cats.map(([name, tokens, color]) => ({ name, tokens, color })), { name: 'Free space', tokens: max - used - bufN, color: 'promptBorder' }, { name: 'Autocompact buffer', tokens: bufN, color: 'inactive' }];
    const cells: { color: string; categoryName: string; squareFullness: number }[] = [];
    for (const c of categories) {
      const n = (c.tokens / max) * 100;
      for (let k = 0; k < Math.round(n); k++) cells.push({ color: c.color, categoryName: c.name, squareFullness: k === Math.round(n) - 1 && n % 1 > 0 && n % 1 < 0.5 ? 0.4 : 1 });
    }
    while (cells.length < 100) cells.push({ color: 'promptBorder', categoryName: 'Free space', squareFullness: 0 });
    const gridRows = Array.from({ length: 10 }, (_, r) => cells.slice(r * 10, r * 10 + 10));
    push(rs, { kind: 'cmd', at: at(0), text: '', cmd: '/context', ctx: { model: 'claude-opus-5-5', totalTokens: used, rawMaxTokens: max, percentage: Math.round((used / max) * 100), categories, gridRows, mcpTools: 4, mcpTokens: 2900, agents: 2, agentTokens: 900, memoryFiles: 3, memoryTokens: 6200, skills: 6, skillTokens: 1800 } });
  }
  // Dialog-system views: a shell ask, a web fetch, an MCP call, a plan long enough for the document view, a batch of queued asks.
  const ask = (id: number, tool: string, input: Record<string, unknown>, extra: Partial<Pending> = {}): Pending => ({ id, tool, summary: tool, input, since: Date.now() - (20 - id) * 3000, respond: () => {}, answer: () => {}, ...extra });
  const R = reach.meta.root; // the stand-in folder, so the asks read as inside the project
  if (demoView === 'ask-shell')
    rs.state.pending = ask(1, 'Bash', { command: 'npm test -- reach', description: 'Run the Reach onboarding tests after the copy change' }, { suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' }] });
  // focus-2: a command on the card, longer than its lines.
  if (demoView === 'focus-2')
    rs.state.pending = ask(1, 'Bash', { command: 'npm test -- reach --coverage --reporter=verbose\nnpx tsc --noEmit -p tsconfig.reach.json\nnpx eslint src/reach --max-warnings 0', description: 'Test, type-check and lint the Reach folder' });
  if (demoView === 'ask-push') rs.state.pending = ask(1, 'Bash', { command: 'git push origin feature/reach', description: 'Push the Reach branch' });
  if (demoView === 'ask-fetch')
    rs.state.pending = ask(1, 'WebFetch', { url: 'https://help.textly.com/sms-templates', prompt: 'Summarise the tone of their SMS templates' }, { suggestions: [{ type: 'addRules', rules: [{ toolName: 'WebFetch', ruleContent: 'domain:help.textly.com' }], behavior: 'allow', destination: 'localSettings' }] });
  if (demoView === 'ask-mcp') rs.state.pending = ask(1, 'mcp__linear__create_issue', { team: 'QSR', title: 'Map Halden price tier_3 in menu sync' }, { mcpServer: 'linear' });
  if (demoView === 'ask-batch') {
    rs.state.pending = ask(1, 'Read', { file_path: `${R}\\src\\reach\\StoreDrill.tsx` }, { agent: 'explore-1' });
    rs.state.queued = [
      ask(2, 'Grep', { pattern: 'labor_pct', path: `${R}\\src\\reports` }, { agent: 'explore-1' }),
      ask(3, 'Edit', { file_path: `${R}\\src\\reach\\MarketDrill.tsx`, old_string: 'const rows = []', new_string: 'const rows = rank(stores)' }, { agent: 'impl-2' }),
      ask(4, 'Bash', { command: 'npm run build', description: 'Build the app' }, { agent: 'impl-1' }),
    ];
    rs.state.waiting = 3;
  }
  if (demoView === 'plan-doc') {
    const plan = [
      '# Harbor drill-ins',
      '',
      '## Data sources',
      'Both drill-ins read the daily store table the Operations page already uses, so v1 needs no new Snowflake queries.',
      '',
      '## Performance drill-in',
      '1. Add `StoreDrill.tsx` under src/reports/drill/ with the story-report kit.',
      '2. Sections: sales vs last year, car count, ticket average, labor %.',
      '3. Reuse `useStoreDaily()`; no new endpoint.',
      '',
      '## Market drill-in',
      '4. Add MarketDrill.tsx with the store ranking table and market totals.',
      '5. Rank by sales vs last year; ties break on car count.',
      '',
      '## Shared filters',
      '6. Date range and store group pickers move into a shared `DrillFilters` component.',
      '7. Filters persist in the URL so a drill-in link can be shared.',
      '',
      '## Tests',
      '8. Snapshot tests for both pages with the demo tenant.',
      '9. A unit test for the ranking tie-break.',
      '10. Run the full report suite before handing back.',
      '',
      '## Out of scope',
      '- Labor % until Harbor sends it.',
      '- Export to PDF.',
    ].join('\n');
    rs.state.pending = ask(1, 'ExitPlanMode', { plan, planFilePath: '~/.claude/plans/harbor-drill-ins.md' });
  }
  // Council call view (QUILL_VIEW=council-call): /council in the Reach session, its council tool row live like a sub-agent.
  if (demoView === 'council-call') {
    rs.state.pending = undefined;
    rs.state.entries = rs.state.entries.filter((e) => !(e.kind === 'tools' && e.calls.some((c) => c.id === 'demo-edit')));
    push(rs, { kind: 'user', at: at(0), text: '/council what to build next in Preamp', uuid: 'u9c' });
    push(rs, { kind: 'assistant', at: at(0), text: 'I will put the question to the council with the context it needs: what is built, what is queued, and the files involved.' });
    push(rs, { kind: 'tools', at: at(0), calls: [call(COUNCIL_TOOL, 'council', 'Council', 'Best route forward for Preamp: split the CSS and renderer now, or build Council and Customize presets next?')] });
    rs.state.busy = true;
  }
  // Draft view: an email draft card (ADR 0025) at the end of the Reach session.
  if (demoView === 'draft') {
    rs.state.pending = undefined;
    rs.state.busy = false;
    rs.state.entries = rs.state.entries.filter((e) => !(e.kind === 'tools' && e.calls.some((c) => c.id === 'demo-edit')));
    push(rs, { kind: 'user', at: at(0), text: 'Draft an email to Dana at Summit saying the new copy ships Friday', uuid: 'u9' });
    const body = ['Hi Dana,', '', 'The phase 2 copy is done: the hero now reads "Your crew, on one screen." and the empty state says "Send first text". It ships with the Friday release.', '', 'If anything reads off to your team, send it over before Thursday and we will fold it in.', '', 'Thanks,', 'Sam'].join('\n');
    push(rs, { kind: 'tools', at: at(0), calls: [{ ...call(DRAFT_TOOL, 'email', 'Draft', 'email to dana@summit.example', { summary: '' }), draft: { kind: 'email', to: 'dana@summit.example', subject: 'Phase 2 copy ships Friday', body } }] });
    push(rs, { kind: 'assistant', at: at(0), text: 'The draft is in the card above; edit it there and copy or open it in your email app.' });
    push(rs, { kind: 'turn', at: at(0), text: '6s' });
  }
  if (demoView === 'walkthrough' || demoView === 'follow-edits') {
    rs.state.pending = undefined;
    rs.state.busy = false;
    rs.state.entries = rs.state.entries.filter((e) => !(e.kind === 'tools' && e.calls.some((c) => c.id === 'demo-edit')));
  }
  // Codex views: a Codex session (ADR 0028) mid-conversation; codex-ask has its question box up, codex-slash its / menu.
  const codexDemo = demoView?.startsWith('codex')
    ? mk('C:\\Dev\\acme-reach', 'Reach copy on Codex', 'c0d3x1', (s) => {
        s.state.model = 'gpt-6.2-sol';
        s.state.ctxTokens = 41_200;
        s.state.ctxMax = 475_000;
        s.state.commands = [
          { name: 'compact', description: 'Clear conversation history but keep a summary in context', argumentHint: '' },
          { name: 'copywriting', description: 'House style for product copy (skill)', argumentHint: '' },
          { name: 'release-notes', description: 'Draft release notes from the git log (skill)', argumentHint: '' },
        ];
        push(s, { kind: 'user', at: at(6), text: 'Tighten the Reach hero copy and show me what changed', uuid: 'cx-t1' });
        push(s, { kind: 'assistant', at: at(6), text: 'I will read the copy file, then edit the hero and empty state.', narration: true });
        push(s, { kind: 'tools', at: at(6), calls: [
          call('Bash', 'Get-Content src/reach/hero.copy.ts', 'Bash', 'Get-Content src/reach/hero.copy.ts', { summary: '', body: ["export const heroCopy = {", "  eyebrow: 'Reach',", "  title: 'Reach every customer, every campaign, from one simple dashboard',"], total: 22 }),
          call('Edit', '', 'Update', 'src/reach/hero.copy.ts', { summary: 'Added 4 lines, removed 2 lines' }),
          { ...call('mcp__sessions__show_code', '', 'Walkthrough', 'src/reach/hero.copy.ts:3-4', { summary: 'Shown' }) },
        ] });
        push(s, { kind: 'assistant', at: at(5), text: 'The hero now reads **"Every customer, one dashboard"** with a one-line body, and the empty state says **"Send first text"**. The walkthrough on the right shows the two changed lines.' });
        push(s, { kind: 'turn', at: at(5), text: '48s' });
        push(s, { kind: 'shell', at: at(4), cmd: 'git status --short', out: ' M src/reach/hero.copy.ts\n', err: '', code: 0 });
        push(s, { kind: 'user', at: at(3), text: 'Now pick a tone for the footnote', uuid: 'cx-t2', forkPoint: 'cx-t1' });
        push(s, { kind: 'assistant', at: at(3), text: 'Two directions fit the brand; I will ask which one you want.', narration: true });
      }, demoView === 'codex' ? undefined : 20, 'codex')
    : undefined;
  // An Antigravity session (view 'agy'): its own modes and thinking levels in the prompt and Details.
  if (demoView === 'agy')
    mk('C:\\Dev\\acme-reach', 'Reach copy on Antigravity', 'a6y001', (s) => {
      s.state.model = 'Gemini 4 Neon';
      s.state.mode = 'acceptEdits';
      s.state.ctxTokens = 18_400;
      s.state.ctxMax = 1_048_576;
      push(s, { kind: 'user', at: at(4), text: 'Tighten the Reach hero copy', uuid: 'ag-t1' });
      push(s, { kind: 'assistant', at: at(4), text: 'The hero now reads **"Every customer, one dashboard"**.' });
      push(s, { kind: 'turn', at: at(4), text: '31s' });
    }, undefined, 'antigravity');
  // Continue on...: the focused session hit its limit with no Claude account left (view 'handoff').
  if (demoView === 'handoff') for (const x of lanes) if (!x.session.state.pending && !x.session.state.busy) x.handoff = { from: 'default', options: [CODEX_ID, AGY_ID] };
  if (codexDemo && demoView === 'codex-ask') {
    codexDemo.session.state.pending = ask(1, 'AskUserQuestion', {
      questions: [{ question: 'Which tone should the footnote take?', header: 'Tone', multiSelect: false, options: [
        { label: 'Plain', description: 'Texts go out from your own number; replies land in the Inbox tab.' },
        { label: 'Warm', description: 'Your customers text you back like a friend; every reply lands in one inbox.' },
      ] }],
    });
  }
  if (demoView === 'walkthrough') {
    const step = (n: number, rel: string, start: number, end: number, note: string) => ({ file: join(rs.cwd, ...rel.split('/')), rel, start, end, note, n });
    const steps = [
      step(1, 'src/reach/index.ts', 1, 1, 'The module only re-exports the copy, so every screen reads the same strings.'),
      step(2, 'src/reach/hero.copy.ts', 4, 5, 'The new title is the short line Summit asked for; the long sentence moved into body so nothing was lost.'),
      step(3, 'src/reach/Hero.tsx', 3, 5, 'Hero renders only the title; body is not shown yet, so the subhead is a follow-up.'),
    ];
    const show = (i: number) =>
      call(SHOW_CODE_TOOL, steps[i].rel, 'Walkthrough', `${steps[i].rel}:${steps[i].start}${steps[i].end !== steps[i].start ? `-${steps[i].end}` : ''}`, { body: [steps[i].note], total: 1, show: 1 });
    push(rs, { kind: 'user', at: at(0), text: '/walkthrough', uuid: 'u9' });
    push(rs, { kind: 'assistant', at: at(0), text: 'Three steps, in reading order. First, where the copy enters the app:' });
    push(rs, { kind: 'tools', at: at(0), calls: [show(0)] });
    push(rs, { kind: 'assistant', at: at(0), text: 'Then the change itself, the hero strings:' });
    push(rs, { kind: 'tools', at: at(0), calls: [show(1)] });
    push(rs, { kind: 'assistant', at: at(0), text: 'And where the title is drawn:' });
    push(rs, { kind: 'tools', at: at(0), calls: [show(2)] });
    push(rs, { kind: 'assistant', at: at(0), text: 'That is the whole change. Ask about any step; Alt+[ and Alt+] page through them.' });
    push(rs, { kind: 'turn', at: at(0), text: '14s' });
    rs.state.walkthrough = { title: 'Reach hero copy', steps, total: 3, at: 1, open: true };
  }
  // Follow edits: an edit lands in the open preview a moment after the window is up (the snapshot catches it mid-fade).
  if (demoView === 'follow-edits') {
    setTimeout(() => {
      rs.state.lastEdit = {
        seq: 1,
        file: join(rs.cwd, 'src', 'reach', 'hero.copy.ts'),
        at: Date.now(),
        hunks: [{ oldStart: 3, newStart: 3, lines: ["   eyebrow: 'Reach',", "-  title: 'Reach every customer, every campaign, from one simple dashboard',", "+  title: 'Every customer, one dashboard',", "+  body: 'Plan, send and measure every campaign in one place.',", "   cta: 'Start a campaign',"] }],
      };
      pushWire();
    }, 1800);
  }
  // Collapsed groups as the fullscreen CLI draws them (QUILL_VIEW=groups focuses it): a finished group, a
  // git group, a file-changing Bash popped out with its diff and a shortened header, and an active group.
  const groups = mk('C:\\Dev\\acme-groups', 'Transcript groups', 'g6h2k8', (s) => {
    const home = 'C:\\Users\\demo';
    /** A call built the way the session builds a real one (cliTool, foldOf, toolResult, gitOps). */
    const real = (name: string, input: Record<string, unknown>, out?: { stdout?: string; stderr?: string; bashEditDiff?: unknown; [k: string]: unknown }, secAgo = 180, running = false): Call => {
      const c: Call = { id: `t${callId++}`, name, summary: '', at: new Date(Date.now() - secAgo * 1000), status: running ? 'running' : 'ok', ...cliTool(name, input, s.cwd, home) };
      const fold = foldOf(name, input, s.cwd, home);
      if (fold) c.fold = fold;
      if (running) return c;
      c.result = toolResult(name, input, out ?? {}, [out?.stdout, out?.stderr].filter(Boolean).join('\n'), false, s.cwd, home);
      if (c.fold && name === 'Bash') {
        const git = gitOps(String(input.command), [out?.stdout ?? '', out?.stderr ?? ''].join('\n'));
        c.fold = { ...c.fold, ...(git.length ? { git } : {}), ...(out?.bashEditDiff ? { popOut: true } : {}) };
      }
      return c;
    };
    const f = (rel: string) => join(s.cwd, ...rel.split('/'));
    // An interrupted turn: the cut Bash reads 'no result recorded' with its '$ cmd' under the summary.
    push(s, { kind: 'user', at: at(15), text: 'tail the sync worker log', uuid: 'g0' });
    const cutBash = real('Bash', { command: 'docker logs -f menu-sync-worker\n  --since 10m\n  --tail 200 | grep -i daypart' }, undefined, 900);
    cutBash.status = 'error';
    cutBash.result = { summary: 'Interrupted · What should Claude do instead?', dim: true };
    cutBash.cut = true;
    push(s, { kind: 'tools', at: at(15), calls: [real('Read', { file_path: f('backend/app/sync/worker.py') }, { file: { numLines: 64 } }, 905), cutBash] });
    push(s, { kind: 'info', at: at(15), text: 'Interrupted · What should Claude do instead?' });
    push(s, { kind: 'user', at: at(12), text: 'the menu sync test is flaky on Sundays, find out why and fix it', uuid: 'g1' });
    // A failed grep that later commands got past: no error stays under the finished group.
    const missed = real('Bash', { command: 'grep -rn "SUNDAY" backend/app/sync' }, { stdout: '' }, 200);
    missed.status = 'error';
    missed.result = { summary: 'Error: Exit code 1' };
    push(s, {
      kind: 'tools',
      at: at(12),
      calls: [
        missed,
        real('Read', { file_path: f('backend/app/sync/dayparts.py') }, { file: { numLines: 88 } }),
        real('Read', { file_path: f('backend/tests/test_menu.py') }, { file: { numLines: 141 } }),
        real('Bash', { command: 'git log --oneline -5 -- backend/app/sync' }, { stdout: '9c1e2f4 Daypart table per store\n77ab310 Menu sync retries' }),
        real('Bash', { command: 'pytest backend/tests/test_menu.py -q' }, { stdout: '1 failed, 11 passed in 2.31s' }),
        real('Bash', { command: 'python -c "import datetime; print(datetime.date(2026, 11, 15).weekday())"' }, { stdout: '6' }),
      ],
    });
    push(s, { kind: 'assistant', at: at(11), text: 'Breakfast ends at 10:30 on weekdays only, so Sunday falls through to lunch. Fixing the table and committing.' });
    push(s, {
      kind: 'tools',
      at: at(10),
      calls: [
        real(
          'Bash',
          {
            command: "python - <<'EOF'\nimport re, pathlib\np = pathlib.Path('backend/app/sync/dayparts.py')\ns = p.read_text()\ns = s.replace(\"WEEKDAYS = range(0, 5)\", \"BREAKFAST_DAYS = range(0, 7)\")\np.write_text(s)\nEOF",
          },
          {
            stdout: '',
            bashEditDiff: {
              files: [
                {
                  filePath: f('backend/app/sync/dayparts.py'),
                  hunks: [{ oldStart: 12, oldLines: 4, newStart: 12, newLines: 4, lines: [' # Breakfast runs until 10:30 local time.', '-WEEKDAYS = range(0, 5)', '+BREAKFAST_DAYS = range(0, 7)', ' BREAKFAST_END = time(10, 30)', ' '] }],
                },
              ],
              moreFiles: 0,
            },
          },
        ),
      ],
    });
    const popped = s.state.entries[s.state.entries.length - 1];
    if (popped.kind === 'tools') popped.calls[0].autoAllowed = true;
    push(s, {
      kind: 'tools',
      at: at(9),
      calls: [
        real('Bash', { command: 'git add -A && git commit -m "Breakfast on Sundays too"' }, { stdout: '[main 3a90aab] Breakfast on Sundays too\n 1 file changed, 1 insertion(+), 1 deletion(-)' }),
        real('Bash', { command: 'git push origin main' }, { stderr: 'To github.com:demo/menu-sync.git\n   9c1e2f4..3a90aab  main -> main' }),
      ],
    });
    push(s, { kind: 'assistant', at: at(8), text: 'Committed and pushed. Running the whole sync suite once more to be sure.' });
    push(s, {
      kind: 'tools',
      at: at(1),
      calls: [
        real('Grep', { pattern: 'BREAKFAST_DAYS', path: f('backend') }, { filenames: [f('backend/app/sync/dayparts.py'), f('backend/app/sync/menu.py')], numFiles: 2 }, 40),
        real('Read', { file_path: f('backend/app/sync/menu.py') }, { file: { numLines: 212 } }, 30),
        real('Bash', { command: 'pytest backend/tests -q -k "menu or daypart"' }, undefined, 14, true),
      ],
    });
    s.state.model = 'claude-opus-5-5';
  }, 52);
  // nowbar / nowbar-idle: the groups turn grows past the window so its prompt scrolls away and the now header shows
  // (idle: the turn finished, 'done in …').
  if (demoView === 'nowbar' || demoView === 'nowbar-idle') {
    const notes = Array.from({ length: 40 }, (_, i) => `- Store ${101 + i}: Sunday breakfast window now matches the weekday table.`).join('\n');
    groups.session.state.entries.splice(groups.session.state.entries.length - 1, 0, { id: 9000, kind: 'assistant', at: at(5), text: `Checked every store's daypart table:\n\n${notes}` });
    if (demoView === 'nowbar-idle') {
      const last = groups.session.state.entries[groups.session.state.entries.length - 1];
      if (last.kind === 'tools') for (const c of last.calls) if (c.status === 'running') c.status = 'ok';
      push(groups.session, { kind: 'turn', at: at(0), text: '12m 4s' });
      groups.session.state.busy = false;
    }
  }
  // resuming: the Harbor session mid-load, the pane's 'Resuming …' line (State.loading), 2 s in.
  if (demoView === 'resuming') harbor.session.state.loading = { sessionId: 'demo-resuming', since: Date.now() - 2000 };
  // session-menu / session-colors / session-custom open the right-click menu on a coloured session.
  // Worktree views: the Reach session in its own worktree (Details' Worktree row); worktree-offer: a second, blank
  // session in Reach's checkout, so its start screen offers a worktree.
  if (demoView === 'worktree') reach.meta.worktree = { repo: reach.meta.root, branch: 'wt/k3f9', into: 'feature/reach', ahead: 3, behind: 1, merged: false };
  // orchestration, team: Reach coordinates two workers, linked as peers, and watches one (Details' Coordinating unit; ADR
  // 0032); team opens the Orchestration view on them.
  if (demoView === 'race') demoRace(harbor, kb);
  if (demoView === 'orchestration' || demoView === 'team') {
    harbor.orchestratorId = reach.id;
    kb.orchestratorId = reach.id;
    harbor.peers = [kb.id];
    kb.peers = [harbor.id];
    reach.watches = new Map([[kb.id, { events: ['done', 'error', 'waiting'] }]]);
    reach.teamNote = `[${'KB search'} \u00b7 10:42] Contract\nGET /search?q= returns { hits, took }`;
    kb.meta.worktree = { repo: kb.meta.root, branch: 'wt/kb-search', into: 'main', ahead: 2, behind: 0, merged: false };
    kb.role = 'Search';
    reach.watchWakes = 3;
    for (const l of [reach, harbor, kb]) l.peerHops = 2;
    recordTeamEvent({ kind: 'spawn', from: reach, to: kb, summary: 'Started it as Search', detail: 'Add GET /search over the articles, with tests.' });
    recordTeamEvent({ kind: 'message', from: kb, to: harbor, summary: 'The search endpoint returns { hits, took }: use hits[].title for the drill-in list.' });
    recordTeamEvent({ kind: 'note', from: kb, to: reach, summary: 'Added to the team note: Contract', detail: 'GET /search?q= returns { hits, took }' });
    seedGoals([{
      id: 'demo-goal', leadId: reach.id, root: reach.meta.root, objective: 'Staff can search the knowledge base', planGate: false, requireCheck: true, maxRounds: 3, rounds: 1, status: 'active', createdAt: Date.now() - 40 * 60_000, updatedAt: Date.now(),
      criteria: [
        { text: 'GET /search returns ranked hits', status: 'met', evidence: 'api/search.py, tests/test_search.py' },
        { text: 'The drill-in list uses the same endpoint', status: 'open' },
        { text: 'Empty and failed searches say so', status: 'open' },
      ],
      reviews: [{ round: 1, at: Date.now() - 12 * 60_000, worker: 'KB search', verdict: 'revise', summary: 'No test for an empty query, and the limit is hard-coded.' }],
    }]);
    recordTeamEvent({ kind: 'watch', from: kb, to: reach, summary: 'Finished its turn', detail: 'The endpoint and its tests are on wt/kb-search.', tone: 'ok' });
  }
  const offer = demoView === 'worktree-offer' ? mk('C:\\Dev\\acme-reach', 'New session', 'w0f3r1', () => {}) : undefined;
  focusLane(details ? details.id : codexDemo ? codexDemo.id : offer ? offer.id : demoView === 'groups' || demoView === 'groups-open' || demoView === 'dense-groups' || demoView?.startsWith('nowbar') ? groups.id : demoView === 'follow' ? followed.id : demoView === 'workflow' || demoView === 'workflow-run' ? kb.id : demoView === 'race' ? harbor.id : demoView?.startsWith('session-') || demoView === 'resuming' ? harbor.id : reach.id);
  if (demoView !== 'walkthrough' && demoView !== 'follow-edits' && demoView !== 'draft' && demoView !== 'council-call') reach.recap = { fromId: 5, text: '1 turn · 4 tools · now waiting on you: Edit' };
}

/** Demo only: the running Explore agent's activity line and counts move, so screenshots show a live agent. */
export function demoAgentTicker() {
  const steps = ['Reading loss_prevention.py', 'Searching for "store.close_at"', 'Reading close_times.py', 'Running pytest -k after_close -q', 'Searching for "eod_event"'];
  let i = 0;
  setInterval(() => {
    for (const l of lanes) {
      const a = l.session.state.agents.find((x) => x.id === 'demo-agent-explore');
      if (!a) continue;
      i = (i + 1) % steps.length;
      a.lastTool = steps[i];
      a.tokens += 400 + ((i * 137) % 500);
      a.rev++;
      push();
    }
    for (const l of lanes) {
      const w = l.session.state.workflows[0]?.agents.find((x) => x.id === 'demo-wf-5');
      if (!w) continue;
      w.lastActivityAt = Date.now();
      w.tokens += 300 + ((i * 91) % 400);
      w.rev++;
      l.session.state.workflows[0].rev++;
      push();
    }
  }, 2500);
}

// ---- the Council (Go > Council; QUILL_VIEW=council): a debate in round 2, Antigravity talking; verdict: all done.
const T = (id: number, seat: Seat, round: number, stance: CouncilTurn['stance'], headline: string, body: string, takeaways: string[], trace: CouncilTurn['trace'], to: string[] = [], agreed = false, ms = 12_000): CouncilTurn => ({ id, seat, name: AGENT_NAME[seat as Agent], agent: seat as Agent, round, stance, headline, body, takeaways, to, agreed, trace, ms, at: Date.now() - (20 - id) * 60_000 });
const DEMO_TURNS: CouncilTurn[] = [
  T(1, 'claude', 1, 'PROPOSAL', 'Build Council first: opinion.ts already does most of the heavy lifting', 'Now that `src/main/index.ts` is split and `src/core/opinion.ts` runs read-only turns on all three agents, Council is the most useful next build. Splitting `styles.css` blocks nothing today.', ['Reuse `askOpinion()` for each turn', 'Add the channels behind `src/shared/ipc.ts`'], [{ tool: 'Read', arg: 'src/core/opinion.ts', status: 'ok', out: 'askOpinion() runs claude, codex, antigravity' }, { tool: 'Read', arg: 'src/main/ipc-review.ts', status: 'ok', out: '53 lines, handle / on / push' }, { tool: 'Note', arg: 'Reusing askOpinion() avoids three new process runners.', status: 'ok' }], [], false, 14_000),
  T(2, 'codex', 1, 'PROPOSAL', 'askOpinion() is stateless: every round would read the same files again', 'askOpinion() starts a fresh process per call (Codex runs ephemeral, Claude does not persist). In a three-round debate each seat loses what it read between rounds. Build Council on persistent read-only engines instead.', ['`ephemeral: true` loses the prompt cache between rounds', 'One engine per seat, kept for the whole debate'], [{ tool: 'Read', arg: 'src/core/opinion.ts', status: 'ok', out: 'persistSession: false; ephemeral: true' }, { tool: 'Read', arg: 'src/core/engine.ts', status: 'ok' }], [], false, 12_000),
  T(3, 'antigravity', 1, 'PROPOSAL', 'Council now, on three persistent engines in plan mode', 'Claude is right on priority and Codex on the design: three engines in plan mode with writes refused. The cache stays warm across rounds and `engine.state.entries` is the trace for free.', ['`Session`, `CodexEngine`, `AcpEngine` in plan mode', 'Tool calls become the trace with no extra parsing'], [{ tool: 'Read', arg: 'src/core/engine.ts', status: 'ok', out: 'state.entries, send(), interrupt(), dispose()' }, { tool: 'Grep', arg: 'plan in src/core/', status: 'ok', out: 'all three engines have a plan mode' }], [], false, 16_000),
  T(4, 'claude', 2, 'CONCEDING', 'Codex is right about the cache: persistent engines, kept out of the rail', 'Codex caught a real flaw: a stateless call per turn reads the same files every round. Antigravity\'s design solves the cache and the trace. One guard: keep the council\'s engines outside `lanes[]` so they never show as sessions.', ['One persistent read-only engine per seat', 'Council engines stay out of `lanes[]`'], [{ tool: 'Grep', arg: 'lanes.push src/main/index.ts', status: 'ok', out: 'addLane pushes to lanes[]' }], ['Codex', 'Antigravity'], true, 9_000),
  T(5, 'antigravity', 2, 'CONVERGING', 'One module owns the seats; the verdict hands off through carryFrom()', 'The seats live in `src/main/council.ts`, disposed on close and quit. Round 1 is blind and in parallel, then turn by turn, and Start session on the verdict reuses the `carryFrom()` hand-off that Continue on already uses.', ['`src/main/council.ts` disposes every seat', 'The verdict starts a real session on any agent'], [{ tool: 'Grep', arg: 'carryFrom src/core/', status: 'ok', out: 'Session, CodexEngine, AcpEngine' }], ['Claude', 'Codex'], true, 8_000),
  T(6, 'codex', 2, 'AGREE', 'Agreed: persistent read-only engines in council.ts', 'No objections left: no cache penalty, the rail stays clean, and the verdict hands off through `carryFrom()`. `tests/ipc.test.ts` covers the new channels.', ['All three seats back Council next', 'Customize presets follow'], [{ tool: 'Read', arg: 'tests/ipc.test.ts', status: 'ok' }], ['Claude', 'Antigravity'], true, 5_000),
];
const R = (t: CouncilTurn, seat: Seat, take: Reaction['take'], text: string): Reaction => ({ seat, name: AGENT_NAME[seat as Agent], agent: seat as Agent, take, text, ms: 4_000, at: t.at + 20_000 });
DEMO_TURNS[3].reactions = [R(DEMO_TURNS[3], 'codex', 'AGREE', 'Claude, right, and the rail guard matters: a council seat in `lanes[]` would show up in the session list and get resumed.'), R(DEMO_TURNS[3], 'antigravity', 'PASS', '')];
DEMO_TURNS[4].reactions = [R(DEMO_TURNS[4], 'claude', 'ADD', 'Antigravity, the hand-off should carry the reactions too, not just the turns, or the new session loses why Codex pushed back.'), R(DEMO_TURNS[4], 'codex', 'OBJECT', 'Antigravity, disposing on quit is not enough: a crashed window leaves `codex app-server` running. `closeAllCodex()` has to cover council seats too.')];
const DEMO_VERDICT: Verdict = {
  by: 'claude',
  route: 'Build Council next on three persistent read-only engines, owned by src/main/council.ts',
  body: '1. `src/core/council.ts`: prompts, parsing, the room (blind round 1, then turn by turn).\n2. `src/main/council.ts`: one engine per seat in plan mode, outside `lanes[]`, disposed on close and quit.\n3. `src/renderer/src/Council.tsx` under Go > Council; the verdict hands off through `carryFrom()`.\n4. Customize presets next, in `viewPrefs.ts`.',
  dissent: [],
  at: Date.now(),
};
/** The demo room: live (round 2, Claude and Codex answering Antigravity's turn) or, with done, finished with its verdict. */
export function demoCouncil(done = false, base?: CouncilWire): CouncilWire {
  const seat = (s: Seat, state: SeatWire['state'], model: string, extra: Partial<SeatWire> = {}): SeatWire => ({ seat: s, agent: s as Agent, name: AGENT_NAME[s as Agent], model, accountId: s === 'codex' ? CODEX_ID : s === 'antigravity' ? AGY_ID : 'default', state, reads: DEMO_TURNS.filter((t) => t.seat === s).reduce((n, t) => n + t.trace.length, 0), ...extra });
  const answering = DEMO_TURNS[4];
  const w: CouncilWire = {
    id: 'demo',
    cwd: 'C:\\Dev\\Personal\\quill',
    question: 'Best route forward for Preamp: split the CSS and renderer now, or build Council and Customize presets next?',
    rounds: 3,
    round: 2,
    pace: 'auto',
    tone: 'floor',
    status: 'running',
    seats: [
      seat('claude', 'reacting', 'claude-opus-5-5'),
      seat('codex', 'up-next', 'gpt-6.2-sol'),
      seat('antigravity', 'listening', 'gemini-4-neon'),
    ],
    turns: [...DEMO_TURNS.slice(0, 4), { ...answering, reactions: answering.reactions!.filter((r) => r.seat === 'codex') }],
    reactingTo: answering.id,
    interjections: [{ id: 100, text: 'Keep it lean: no new settings for this.', at: DEMO_TURNS[3].at + 40_000, round: 2 }],
    points: [],
    startedAt: Date.now() - 20 * 60_000,
    ...base,
  };
  const table = w.seats.map((s) => ({ id: s.seat, name: s.name }));
  if (!done) return { ...w, points: pointsOf(w.turns, table) };
  return { ...w, status: 'done', turns: DEMO_TURNS, points: pointsOf(DEMO_TURNS, table), verdict: DEMO_VERDICT, reactingTo: undefined, seats: w.seats.map((s) => ({ ...s, state: 'agreed', activity: undefined, live: undefined })) };
}
