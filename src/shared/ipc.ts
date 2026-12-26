// The IPC contract: every channel between the renderer (through src/preload/index.ts) and main, with its
// arguments and result. Main registers handlers with handle() / on() from src/main/ipc.ts and sends events with
// push(); preload builds window.quill from these types. A handler, a preload method or a renderer call that does
// not match its entry here fails to compile. Type imports only: this file has no runtime code.
import type { GitOp, LaneGitInfo } from '../core/gitinfo';
import type { GoalInput } from '../core/goal';
import type { ProjectScript } from '../core/scripts';
import type { HttpAsk } from '../core/renderers';
import type { HttpReply } from '../main/httpask';
import type { RailMode, UserProject } from '../main/userprojects';
import type { PastReply, ReopenReply } from '../core/pastlist';
import type { ChangeStat, OutsideChange, DirEntry, EntriesPatch, FileDiff, FileView, LanesWire, RevertRequest, RevertResult, SaveResult, RecentProject, ResumeScope, SessionInfo, SessionSummary, PermBehavior, PermRules, PermSource, StatusInfo, UsageStats, HookRow, PlanInfo, PreviewRow, OutputStyleRow, AutoModeInfo, AutoOp, MemoryToggles, ModelSuccessor, WinAction, WinInfo } from '../main/index';
import type { ServersOverview, LaneCheck, RecordWire, UsageWire, CommitInfo, PrInfo } from '../main/index';
import type { LimitPace } from '../main/usage';
import type { AgentItem, ContextReport, Decision, McpServer, PromptImage } from '../core/session';
import type { AccountInfo } from '../main/accounts';
import type { Words } from '../core/words';
import type { OpinionBy, OpinionResult, OpinionWhat } from '../main/opinions';
import type { CouncilPace, CouncilTone, CouncilWire } from '../core/council';
import type { CouncilHandoff, CouncilSeatOption } from '../main/council';

/** Renderer -> main with an answer (ipcRenderer.invoke, ipcMain.handle). The key is the channel name. */
export interface Invoke {
  /** The Council (Go > Council): the room now (null: none) and who can sit. */
  /** accounts: every account that can sit; table: the seats a new council starts with (account ids); max: most seats. */
  councilGet: () => Promise<{ wire: CouncilWire | null; accounts: CouncilSeatOption[]; table: string[]; max: number }>;
  /** seats: one account id per seat (an account may sit twice). */
  /** A new project of yours (userprojects.ts), optionally with a first folder; answers its id. */
  projectNew: (name: string, folder?: string) => Promise<string>;
  councilStart: (a: { cwd: string; question: string; seats: string[]; rounds: number; pace?: CouncilPace; tone?: CouncilTone }) => Promise<{ wire?: CouncilWire; error?: string }>;
  /** The verdict carried on: a session on one seat's agent. */
  councilHandoff: (h: CouncilHandoff) => Promise<{ ok: boolean; text: string; laneId?: string }>;
  /** Second opinion: another agent (by) reviews the session's plan or changes, read-only; progress comes as codexProgress. */
  /** The project's check command and its last run (Details' Check row). */
  laneCheckInfo: (laneId: string) => Promise<LaneCheck>;
  secondOpinion: (laneId: string, by: OpinionBy, what: OpinionWhat) => Promise<OpinionResult>;
  /** Chat renderers: the commits a reply names that exist in the session's repo, one commit's diff, and the PRs /
   *  issues it names (gh). */
  commitsInfo: (laneId: string, hashes: string[]) => Promise<CommitInfo[]>;
  commitDiff: (laneId: string, hash: string) => Promise<string>;
  prsInfo: (laneId: string, nums: number[]) => Promise<PrInfo[]>;
  /** The Usage screen's data for today, 7d or 30d (usage.ts). */
  usage: (range: 'today' | '7d' | '30d') => Promise<UsageWire>;
  /** Where each account's 5-hour window is heading, by account id (the limits hover card). */
  limitPace: () => Promise<Record<string, LimitPace>>;
  /** The Terminal tab: the shells this machine has; start (or reattach to) a terminal ('<session id>#<n>'), returns its output so far. */
  termShells: () => Promise<{ id: string; name: string }[]>;
  termStart: (key: string, shellId: string | undefined, cols: number, rows: number) => Promise<string>;
  /** The Context display: Claude Code's breakdown plus the steps the app measured. */
  contextReport: (laneId: string) => Promise<ContextReport | null>;
  sessionRecord: (laneId: string) => Promise<RecordWire | null>;
  /** Build the record from the whole conversation (sessions that started before the record existed). */
  readRecord: (laneId: string) => Promise<{ ok: boolean; error?: string }>;
  /** The menus: minimize / maximize, dev reload / devtools, and edit actions on the focused element; 'info' only reads. */
  winAction: (a: WinAction) => Promise<WinInfo | undefined>;
  /** /add-dir: check only validates the path; remember also saves it in the local settings. */
  addDir: (laneId: string, dir: string, how?: 'check' | 'remember') => Promise<{ ok: boolean; dir?: string; error?: string }>;
  removeDir: (laneId: string, dir: string) => Promise<boolean>;
  /** /permissions: the rules and extra directories, with the settings file each comes from. */
  permRules: (laneId: string) => Promise<PermRules | undefined>;
  /** /permissions: add or delete a rule in a settings file; the error text, or undefined when it was saved. */
  permEdit: (laneId: string, op: 'add' | 'delete', behavior: PermBehavior, rule: string, source: PermSource) => Promise<string | undefined>;
  /** /status and /config: account, setting sources and the settings /config lists. */
  /** /status and /config without waiting on Claude (account: the last one this session reported, if any). */
  statusInfo: (laneId: string) => Promise<StatusInfo | undefined>;
  /** The same with the account Claude reports now (a round trip to its process). */
  statusAccount: (laneId: string) => Promise<StatusInfo | undefined>;
  configSet: (laneId: string, id: string, value: boolean | string) => Promise<string | undefined>;
  outputStyles: (laneId: string) => Promise<OutputStyleRow[]>;
  autoModeInfo: (laneId: string) => Promise<AutoModeInfo | undefined>;
  autoModeEdit: (laneId: string, op: AutoOp) => Promise<string | undefined>;
  autoModeEnvEdit: (laneId: string, draft: string[], expected: string[]) => Promise<{ saved?: 'saved' | 'replaced'; problem?: string; draft?: string[]; canReopen?: boolean }>;
  autoModeView: (laneId: string, text: string) => Promise<string>;
  memoryToggles: (laneId: string) => Promise<MemoryToggles | undefined>;
  setMemoryToggle: (laneId: string, key: 'autoMemory' | 'autoDream', on: boolean) => Promise<string | undefined>;
  /** /stats: totals from Claude Code's transcripts on this machine (all time, last 7 and 30 days). */
  usageStats: () => Promise<UsageStats>;
  /** /context: print the CLI's grid; false when Claude Code can't be asked. */
  showContext: (laneId: string, cmd: string) => Promise<boolean>;
  transcriptText: (laneId: string) => Promise<{ text: string; name: string } | undefined>;
  setDefaultEffort: (laneId: string, effort: string) => Promise<boolean>;
  sessionInfo: (laneId: string) => Promise<SessionInfo | undefined>;
  exportTranscript: (laneId: string, name?: string) => Promise<{ ok: boolean; path?: string; error?: string }>;
  /** Saved secrets (Settings > Accounts): names only ever come back, never a value. */
  secretNames: () => Promise<string[]>;
  secretSave: (name: string, value: string) => Promise<{ ok: boolean; error?: string }>;
  secretRemove: (name: string) => Promise<{ ok: boolean; error?: string }>;
  /** Snip: a picture of each screen without the app's window, then one of the window; empty when nothing can be captured. */
  snipScreens: () => Promise<{ name: string; png: Uint8Array<ArrayBuffer> }[]>;
  clipboardImage: () => Promise<{ data: string; mediaType: string } | undefined>;
  copyImage: (dataUrl: string) => Promise<boolean>;
  modelSuccessor: (laneId: string) => Promise<ModelSuccessor | undefined>;
  modelSuccessorMark: (laneId: string, to: string, what: 'shown' | 'answered') => Promise<boolean>;
  keybindings: () => Promise<unknown>;
  listFiles: (laneId?: string) => Promise<string[]>;
  /** Details' Git unit: the session's repo now (null outside one), and what it may do there: never a push (ADR 0010). */
  laneGitInfo: (laneId: string) => Promise<LaneGitInfo | null>;
  laneGitAction: (laneId: string, op: GitOp) => Promise<{ ok: boolean; note: string }>;
  /** Details' Scripts unit: what the project can run, as typed in the Terminal tab. */
  laneScripts: (laneId: string) => Promise<ProjectScript[]>;
  openMailto: (url: string) => Promise<boolean>;
  pickFolder: () => Promise<void>;
  setDefaultModel: (laneId: string, model: string) => Promise<boolean>;
  editInEditor: (laneId: string, text: string) => Promise<string | null>;
  viewInEditor: (laneId: string, text: string) => Promise<boolean>;
  editorName: () => Promise<string | undefined>;
  planInfo: (laneId: string) => Promise<PlanInfo | null>;
  openPlan: (laneId: string) => Promise<string | null>;
  hooksInfo: (laneId: string) => Promise<{ rows: HookRow[]; disabled: boolean } | null>;
  copyFullResponse: (laneId: string, set?: boolean) => Promise<boolean>;
  writeCopy: (laneId: string, text: string, name: string) => Promise<string | null>;
  /** Every server the app runs or ran, plus other listeners on the dev ports (the Servers screen). */
  serversOverview: () => Promise<ServersOverview>;
  /** A server's last output lines. */
  serverLog: (serverId: string) => Promise<string[]>;
  /** Start a server again with its own command; the error text when it fails (also toasted). */
  restartServer: (serverId: string) => Promise<string | undefined>;
  /** Merge the worktree's branch, then close the session and remove the worktree; the error text when it fails (also toasted). */
  mergeWorktree: (laneId: string) => Promise<string | undefined>;
  /** Remove the worktree, its branch and the session (main confirms first when work would be lost). */
  discardWorktree: (laneId: string) => Promise<string | undefined>;
  /** Push the worktree's branch to origin and open GitHub's new pull request page, after main asked; the error text when it fails (also toasted). */
  openPr: (laneId: string) => Promise<string | undefined>;
  /** Link two sessions yourself: other as this one's worker, as its peer, or watched by it; the error text when it cannot be (also toasted). */
  pairSessions: (laneId: string, other: string, as: 'worker' | 'peer' | 'watch') => Promise<string | undefined>;
  /** Send to...: a reply of one session as a message in another, and watch that one if asked; the error text when it was not sent. */
  sendToSession: (fromLaneId: string, toLaneId: string, text: string, watch?: boolean) => Promise<string | undefined>;
  /** /race: the same prompt on two agents, each in its own worktree; args as typed. The error text when it did not start. */
  startRace: (laneId: string, args: string) => Promise<string | undefined>;
  /** Merge this racer (main asks first, and whether to discard the other); the error text when it fails. */
  raceMerge: (laneId: string) => Promise<string | undefined>;
  /** Goals (docs/systems/orchestration.md, Goals): set one for a Lead session; approve its plan, with notes if you like;
   *  answer its question, change its plan or ask for tweaks. The error text when it cannot be. */
  startGoal: (leadId: string, input: GoalInput) => Promise<string | undefined>;
  approveGoalPlan: (goalId: string, feedback?: string) => Promise<string | undefined>;
  replyGoal: (goalId: string, text: string) => Promise<string | undefined>;
  /** A repo's standards (.claude/project.json), by a session or a project; null when it has no project folder. check: its check command. */
  projectStandards: (laneOrProjectId: string) => Promise<{ root: string; standards: string[]; check?: string } | null>;
  /** Save them (root: as projectStandards gave it); answers them as kept. */
  setProjectStandards: (root: string, standards: string[]) => Promise<{ ok: boolean; standards?: string[]; error?: string }>;
  /** A project's check command ('' none set); null when it has no folder. */
  projectCheck: (id: string) => Promise<{ check: string } | null>;
  changeStats: (laneId?: string, paths?: string[]) => Promise<Record<string, ChangeStat>>;
  /** The Changes tab's files outside the folder: what Claude did to each, from the transcript. */
  outsideChanges: (laneId: string, paths: string[]) => Promise<OutsideChange[]>;
  /** One sub-agent's steps, for its agent view. */
  agentLog: (laneId: string, agentId: string) => Promise<{ log: AgentItem[]; dropped: number; prompt?: string; result?: string } | undefined>;
  /** The end of a background task's output (last 8 KB), and its full size. */
  taskOutput: (laneId: string, taskId: string) => Promise<{ output: string; total: number } | undefined>;
  stopTask: (laneId: string, taskId: string) => Promise<boolean>;
  /** Ctrl+B: move the running command (or agent) to the background; false when nothing could move. */
  backgroundTasks: (laneId: string) => Promise<boolean>;
  /** Re-read MCP server status (start: run Claude for this session if it isn't yet). */
  mcpRefresh: (laneId: string, start?: boolean) => Promise<McpServer[] | undefined>;
  /** Reconnect / enable / disable a server; the error text when it fails. */
  mcpAction: (laneId: string, name: string, action: 'reconnect' | 'enable' | 'disable') => Promise<string | undefined>;
  recentProjects: () => Promise<RecentProject[]>;
  addAccount: (token: string, label?: string) => Promise<{ ok: true; account: AccountInfo } | { ok: false; error: string }>;
  /** Re-reads every account's usage now (saved accounts by a one-word message); resolves when done. */
  syncUsage: () => Promise<void>;
  /** An image path in a reply, read for its card in the chat (images only, at most 12 MB). */
  readImageFromChat: (laneId: string, path: string) => Promise<{ url: string; w?: number; h?: number; path: string } | undefined>;
  /** A Request rack's Send: to a server on this machine only (src/main/httpask.ts). */
  httpSend: (laneId: string, ask: HttpAsk) => Promise<HttpReply>;
  /** A reply's .html page (a full path, or one in the session's folder): its full path, or undefined when it is not there. */
  pageFromChat: (laneId: string, path: string) => Promise<string | undefined>;
  /** Ctrl+click on a path in a reply: 'preview' (open it in Files), 'opened' (its Windows app), or 'missing'. */
  openPathFromChat: (laneId: string, path: string) => Promise<'preview' | 'opened' | 'missing'>;
  /** Settings > Words (src/core/words.ts): read, save (answers with what was kept), and hear every change. */
  getWords: () => Promise<Words>;
  setWords: (w: Words) => Promise<Words>;
  rewindFiles: (laneId: string, entryId: number, dryRun: boolean) => Promise<{ ok: boolean; error?: string; files?: string[]; insertions?: number; deletions?: number }>;
  rewindChat: (laneId: string, entryId: number) => Promise<string | undefined>;
  forkLane: (laneId: string, entryId: number) => Promise<{ laneId: string; text: string } | undefined>;
  listSessions: (laneId?: string, scope?: ResumeScope) => Promise<SessionSummary[]>;
  /** Every saved conversation, for the sidebar. others: Codex's and Antigravity's too (each starts its agent, so they are asked for after the first paint). defaultFolder belongs to no project; rev: `pastChanged`. */
  pastConversations: (others: boolean) => Promise<PastReply<SessionSummary>>;
  /** One of those as a new session, asked for from laneId: on the conversation's own agent, on that session's account when it is one of that agent's. */
  reopenConversation: (laneId: string, conversationId: string) => Promise<ReopenReply>;
  archiveSession: (laneId: string, sessionId: string, archived: boolean, dir?: string) => Promise<boolean>;
  renameSession: (laneId: string, sessionId: string, title: string, dir?: string) => Promise<boolean>;
  sessionPreview: (laneId: string, sessionId: string, dir?: string) => Promise<{ rows: PreviewRow[]; count: number } | null>;
  loadSession: (laneId: string, id: string, when?: number) => Promise<boolean>;
  /** A saved conversation from another folder: a new session in that folder. */
  openSessionIn: (cwd: string, id: string, accountFrom?: string, engine?: 'codex' | 'antigravity', fork?: boolean) => Promise<boolean>;
  /** Prompts typed in this session's folder, from Claude Code's ~/.claude/history.jsonl, oldest first. */
  promptHistory: (laneId: string) => Promise<{ text: string; at: number }[]>;
  /** /btw: a side question answered from the session's context; never enters the conversation. */
  btw: (laneId: string, question: string) => Promise<{ text?: string; error?: string }>;
  /** New project: pick a folder (system dialog), then make the project (folder, git init). */
  chooseFolder: (from?: string) => Promise<string | undefined>;
  /** Esc after a usage limit: don't continue by itself. */
  cancelAutoContinue: (laneId: string) => Promise<boolean>;
  listDir: (rel: string, laneId?: string) => Promise<DirEntry[]>;
  readFile: (rel: string, laneId?: string) => Promise<FileView>;
  diffFile: (rel: string, laneId?: string) => Promise<FileDiff>;
  /** Save from the preview editor; refused (reason 'changed') when the file changed on disk since expectedHash, unless force. */
  writeFile: (laneId: string, rel: string, text: string, expectedHash: string, force: boolean, fmt: { eol: 'crlf' | 'lf'; bom: boolean; root?: string }) => Promise<SaveResult>;
  /** Changes' per-hunk Revert / its undo: refused unless the file still has req.hash; tells the session. */
  revertHunk: (laneId: string, rel: string, req: RevertRequest) => Promise<RevertResult>;
  /** Watch a file open in the editor; returns the watch id that onFileChanged reports. */
  watchFile: (laneId: string, rel: string) => Promise<number>;
}

/** Renderer -> main, no answer (ipcRenderer.send, ipcMain.on). */
export interface Send {
  /** The Council's moderator: words every seat hears next, pause / resume, one turn while paused, the verdict now, end it. */
  councilSay: (text: string) => void;
  councilPause: (paused: boolean) => void;
  councilStep: () => void;
  councilPace: (pace: CouncilPace) => void;
  councilTone: (tone: CouncilTone) => void;
  councilVerdict: () => void;
  councilClose: () => void;
  secondOpinionCancel: (laneId: string) => void;
  /** A session's record (decisions, changes of direction, commits, milestones) for its Changes tab. */
  /** GitHub account per project: pick one (null: gh's active account), or add one (a terminal on gh auth login). */
  setGithubAccount: (root: string, login: string | null) => void;
  /** kind: 'codex' or 'antigravity' runs that CLI's login instead of gh's. */
  ghLoginStart: (cols: number, rows: number, kind?: 'codex' | 'antigravity') => void;
  ghLoginInput: (data: string) => void;
  ghLoginStop: () => void;
  termInput: (laneId: string, data: string) => void;
  termResize: (laneId: string, cols: number, rows: number) => void;
  termKill: (laneId: string) => void;
  /** Re-read gh's accounts (at most every 20 s): one added in a terminal shows up. */
  reloadGithub: () => void;
  closeApp: () => void;
  /** While Claude works: steer (default) or queue for after the turn. */
  // Every action names its session, so nothing can land on a different one than you were looking at.
  send: (laneId: string, text: string, queue?: boolean, images?: PromptImage[]) => void;
  /** Teams (docs/systems/orchestration.md): let a session start and message others without asking; your edit of its team's
   *  note (base: the text you started from, so what agents added meanwhile is kept); end a link or a watch; stop every
   *  turn in its team and hold watches and peer messages until you write again. */
  setOrchestration: (laneId: string, on: boolean) => void;
  setTeamNote: (laneId: string, text: string, base: string) => void;
  unpairSessions: (laneId: string, other: string) => void;
  unwatchSession: (laneId: string, target: string) => void;
  stopTeam: (laneId: string) => void;
  /** End a goal, or put a reviewed one away; sessions and worktrees stay. */
  dismissGoal: (goalId: string) => void;
  /** Paused watches and spent messages start over without a prompt. */
  resumeWatches: (laneId: string) => void;
  /** Verify before done on or off for a session (ADR 0032). */
  wrapup: (laneId: string) => void;
  wrapupCancel: (laneId: string) => void;
  setVerify: (laneId: string, on: boolean) => void;
  /** Run the project's check in this session's folder (Details' Check row); LaneSummary.checking says while it runs. */
  runLaneCheck: (laneId: string) => void;
  messageAgent: (laneId: string, agentId: string, text: string, images?: PromptImage[]) => void;
  /** '!' mode: run a command in the session folder; its output goes to Claude with the next message. */
  shell: (laneId: string, cmd: string) => void;
  /** The '/' menu asks for Claude Code's command list (arrives with the next state). */
  loadCommands: (laneId: string) => void;
  /** A command Preamp ran itself: '> cmd' then what it printed, or (no cmd) a plain note line. */
  note: (laneId: string, text: string, cmd?: string) => void;
  openMemoryFile: (laneId: string, file: string) => void;
  interrupt: (laneId: string) => void;
  cycleMode: (laneId: string) => void;
  setMode: (laneId: string, m: string) => void;
  /** Walkthrough: show step index (Prev / Next), or close the panel. */
  walkTo: (laneId: string, index: number) => void;
  walkClose: (laneId: string) => void;
  /** Draft cards: an edited draft's whole text (held for the next prompt), and Open in email app (mailto: only). */
  draftEdit: (laneId: string, callId: string, text: string) => void;
  /** Answers carry the lane and prompt ids so they can only reach the prompt that was shown. */
  respond: (laneId: string, id: number, d: Decision) => void;
  unqueue: (laneId: string, i: number) => void;
  newSession: (laneId: string) => void;
  continueHere: (laneId: string) => void;
  setEffort: (laneId: string, v: string) => void;
  setThinking: (laneId: string, on: boolean) => void;
  setModel: (laneId: string, v: string) => void;
  newLane: (dir?: string, prompt?: string) => void;
  /** A new session on Codex instead of Claude Code (in dir, else C:\Dev). */
  newAgentLane: (engine: 'claude' | 'codex' | 'antigravity', dir?: string) => void;
  projectEdit: (id: string, patch: Partial<Omit<UserProject, 'id'>>) => void;
  /** Set the check command in the project's first folder (.claude/project.json); '' removes it. */
  setProjectCheck: (id: string, check: string) => void;
  projectDrop: (id: string) => void;
  projectOrder: (ids: string[]) => void;
  laneProject: (laneId: string, projectId: string) => void;
  lanePin: (laneId: string, pinned: boolean) => void;
  laneOrder: (ids: string[]) => void;
  railMode: (mode: RailMode) => void;
  newLaneInProject: (projectId: string, engine?: 'codex' | 'antigravity') => void;
  focusLane: (id: string) => void;
  closeLane: (id: string) => void;
  /** Undo the last close: the session comes back in its old place. */
  reopenLane: () => void;
  openTrustFile: (laneId: string, file: string) => void;
  renameLane: (id: string, name: string) => void;
  setLaneColor: (id: string, color: string | null) => void;
  duplicateLane: (id: string) => void;
  /** Stop a dev server the app runs for this session (dev_server). */
  stopServer: (laneId: string, serverId: string) => void;
  /** Open a server's log file in the user's editor. */
  openServerLog: (serverId: string) => void;
  /** A new session in its own git worktree of this session's repo (src/main/worktrees.ts). */
  newWorktreeSession: (laneId: string) => void;
  /** A blank session moves into a new worktree of its repo. */
  moveToWorktree: (laneId: string) => void;
  retryLane: (laneId: string) => void;
  openConnectorSettings: () => void;
  trustFolder: (laneId: string) => void;
  setPanes: (ids: string[], onScreen: boolean) => void;
  retargetLane: (laneId: string, dir: string) => void;
  startInProject: (laneId: string, projectId: string) => void;
  setLaneAccount: (laneId: string, accountId: string) => void;
  /** Continue on...: this session's conversation carried to another account or agent, in a new session beside it. */
  continueOn: (laneId: string, accountId: string) => void;
  dismissHandoff: (laneId: string) => void;
  removeAccount: (id: string) => void;
  renameAccount: (id: string, label: string) => void;
  setAccountColor: (id: string, hex: string) => void;
  setDefaultAccount: (id: string) => void;
  setSwitchPlan: (order: string[], off: string[]) => void;
  openSetupToken: () => void;
  /** Add an account in one go: claude setup-token in a small terminal; the token is spotted and saved. */
  setupTokenStart: (cols: number, rows: number) => void;
  setupTokenInput: (data: string) => void;
  setupTokenStop: () => void;
  /** Later: save a prompt in this session without sending, remove one, or move one to a position (0 = top). */
  laterAdd: (laneId: string, text: string) => void;
  laterRemove: (laneId: string, itemId: string) => void;
  laterMove: (laneId: string, itemId: string, to: number) => void;
  btwCancel: (laneId: string) => void;
  unwatchFile: (id: number) => void;
}

type GhLoginDone = { ok: boolean; login?: string; added?: boolean; error?: string };
type SetupTokenDone = { ok: boolean; label?: string; error?: string };

/** Main -> renderer events (webContents.send, push()): channel -> its arguments. */
export interface Push {
  /** The focused session's full state (the renderer asks with 'ready'). */
  state: [s: unknown];
  /** Transcript changes for the focused session (only entries that changed). */
  entries: [p: EntriesPatch];
  /** Every session's summary, for the rail. */
  lanes: [l: LanesWire];
  /** The saved conversations changed: rev goes up each time. closedLane: because this session closed. */
  pastChanged: [rev: number, closedLane?: string];
  /** A short status-bar line (e.g. a server started). */
  notice: [text: string];
  /** A session's record changed (by conversation id): the Changes tab re-reads it. */
  record: [sessionId: string];
  ghLoginData: [data: string];
  ghLoginDone: [r: GhLoginDone];
  setupTokenData: [data: string];
  setupTokenDone: [r: SetupTokenDone];
  termData: [key: string, data: string];
  termExit: [key: string, code: number];
  /** A notification was clicked: open that session. */
  jump: [id: string];
  /** The window is closing: the renderer answers with 'closeReply'. */
  closeRequest: [];
  words: [w: Words];
  /** What a running /codex-review is doing (the command Codex just ran). */
  codexProgress: [laneId: string, line: string];
  /** A file open in the editor changed on disk (the watch id from watchFile). */
  fileChanged: [id: number];
  /** The Council room changed (null: closed). */
  council: [w: CouncilWire | null];
}

/** Renderer -> main messages preload sends on its own, outside window.quill. */
export interface Internal {
  /** onState subscribed: send the state now. */
  ready: () => void;
  /** The answer to closeRequest: true closes now. */
  closeReply: (ok: boolean) => void;
}

/** The subscriptions and helpers window.quill has besides the channels; each on* returns its unsubscribe. */
export interface Events {
  onState: (cb: (s: unknown) => void) => () => void;
  onEntries: (cb: (p: EntriesPatch) => void) => () => void;
  onLanes: (cb: (l: LanesWire) => void) => () => void;
  onNotice: (cb: (text: string) => void) => () => void;
  onRecord: (cb: (sessionId: string) => void) => () => void;
  onPastChanged: (cb: (rev: number, closedLane?: string) => void) => () => void;
  onGhLogin: (cb: (data: string) => void, done: (r: GhLoginDone) => void) => () => void;
  onSetupToken: (cb: (data: string) => void, done: (r: SetupTokenDone) => void) => () => void;
  onTermData: (cb: (laneId: string, data: string) => void) => () => void;
  onTermExit: (cb: (laneId: string, code: number) => void) => () => void;
  onJump: (cb: (id: string) => void) => () => void;
  /** cb returns true to close now, or false while it asks about unsaved edits (then closeApp). */
  onCloseRequest: (cb: () => boolean) => () => void;
  onWords: (cb: (w: Words) => void) => () => void;
  onCodexProgress: (cb: (laneId: string, line: string) => void) => () => void;
  onFileChanged: (cb: (id: number) => void) => () => void;
  onCouncil: (cb: (w: CouncilWire | null) => void) => () => void;
  /** A dropped / pasted file's path on disk. */
  pathForFile: (f: File) => string;
}

/** window.quill. */
export type QuillApi = Invoke & Send & Events;
