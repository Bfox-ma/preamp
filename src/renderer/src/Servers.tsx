// Dev servers the app runs for sessions (dev_server): the Servers screen (every session's servers, grouped by
// session, plus other listeners on the dev ports), its rail key, and the open-row block (command, the last output
// lines, Open / Restart / Stop / Full log) that Details uses for one session's servers. See docs/systems/dev-servers.md.
import React, { useEffect, useRef, useState } from 'react';
import type { LaneSummary, ServerRow, ServersOverview } from '../../main/index';
import { Ico } from './icons';
import { focusSession } from './instant';
import { BackToSessions, Vfd } from './ui';

export const OPEN_SERVERS = 'quill:servers-toggle';
const SHOW_SERVERS = 'quill:servers-show';
let shown = false;
export const serversShown = () => shown;

/** App's center switch for the Servers screen, like the Queue's: the rail key and Go > Servers toggle it. */
export function useServersSwitch<V extends string>(view: V, setView: (v: V) => void) {
  const live = useRef({ view, setView });
  live.current = { view, setView };
  shown = view === 'servers';
  useEffect(() => {
    const toggle = () => live.current.setView((live.current.view === 'servers' ? 'lanes' : 'servers') as V);
    const show = () => live.current.setView('servers' as V);
    window.addEventListener(OPEN_SERVERS, toggle);
    window.addEventListener(SHOW_SERVERS, show);
    return () => {
      window.removeEventListener(OPEN_SERVERS, toggle);
      window.removeEventListener(SHOW_SERVERS, show);
    };
  }, []);
}

/** Lines that read as trouble: a 5xx request, a traceback, an error or exception. */
const BAD = /\b5\d\d\b(?!\d)|Traceback|Error\b|Exception|ERR!|failed to|ELIFECYCLE/i;

/** The last output lines of one server, re-read every 1.5 s while shown (live) and kept scrolled to the end. */
export function ServerLog({ id, live, rows = 10 }: { id: string; live: boolean; rows?: number }) {
  const [lines, setLines] = useState<string[]>([]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let gone = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      window.quill.serverLog(id).then(
        (l) => {
          if (gone) return;
          setLines(l);
          if (live) t = setTimeout(load, 1500);
        },
        () => {},
      );
    void load();
    return () => {
      gone = true;
      if (t) clearTimeout(t);
    };
  }, [id, live]);
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);
  return (
    <div className="srv-log" ref={box} style={{ maxHeight: `${rows * 1.6 + 1.2}em` }}>
      {lines.length ? lines.map((x, i) => <div key={i} className={BAD.test(x) ? 'bad' : undefined}>{x}</div>) : <div className="srv-none">No output yet</div>}
    </div>
  );
}

/** The keys under an open server: Open / Restart / Stop / Full log while it runs; Restart / Full log / Dismiss once it exited. */
export function ServerKeys({ laneId, id, url, exited }: { laneId: string; id: string; url: string; exited: boolean }) {
  const [busy, setBusy] = useState(false);
  const restart = () => {
    setBusy(true);
    void window.quill.restartServer(id).finally(() => setBusy(false));
  };
  return (
    <div className="srv-keys">
      {!exited && (
        <button className="df-x" title={`Open ${url}`} onClick={() => window.open(url)}>
          Open
        </button>
      )}
      <button className="df-x" disabled={busy} title="Start it again with the same command" onClick={restart}>
        {busy ? 'Starting…' : 'Restart'}
      </button>
      <button className="df-x" title={exited ? 'Remove it from the list' : 'Stop it and everything it started'} onClick={() => window.quill.stopServer(laneId, id)}>
        {exited ? 'Dismiss' : 'Stop'}
      </button>
      <button className="df-x" title="The whole log file, in your editor" onClick={() => window.quill.openServerLog(id)}>
        Full log
      </button>
    </div>
  );
}

/** The rail foot's SERVERS key: lit while any session has a server, red when one crashed; the number running. */
export const ServersKey = React.memo(function ServersKey({ lanes, strip }: { lanes: LaneSummary[]; strip?: boolean }) {
  const running = lanes.reduce((n, l) => n + l.ports.length, 0);
  const crashed = lanes.reduce((n, l) => n + (l.crashed?.length ?? 0), 0);
  const lamp = crashed ? 'error' : running ? 'done' : 'off';
  return (
    <button
      className={`${strip ? 'strip-btn' : 'pk-k rl-key'}${running || crashed ? '' : ' dim'}${shown ? ' on' : ''}`}
      aria-label={strip ? `Servers, ${running} running${crashed ? `, ${crashed} crashed` : ''}` : undefined}
      tabIndex={-1}
      onClick={() => window.dispatchEvent(new Event(OPEN_SERVERS))}
      title={`Servers: every session's dev servers${running ? `, ${running} running` : ''}${crashed ? `, ${crashed} crashed` : ''}`}
    >
      {strip ? (
        <>
          <Ico n="server" />
          {running + crashed > 0 && <span className={`sw-badge${crashed ? ' err' : ''}`}>{crashed || running}</span>}
        </>
      ) : (
        <>
          <span className="rl-key-top">
            <span className={`hf-lamp ${lamp}`} aria-hidden="true" />
            {running > 0 && <span className="rl-key-n">{running}</span>}
          </span>
          <span className="pk-g">Servers</span>
        </>
      )}
    </button>
  );
});

const ago = (t: number) => {
  const m = Math.max(0, Math.round((Date.now() - t) / 60_000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

/** One server's row (design S1, 2026-12-16): lamp, name, the port on the VFD, the command, uptime, and its keys
 *  (Open, Logs, Stop; a crashed one Restart and Logs). Logs opens its output under it. */
function ServerLine({ s, open, onLogs }: { s: ServerRow; open: boolean; onLogs: () => void }) {
  const [busy, setBusy] = useState(false);
  const ex = s.status === 'exited';
  const restart = () => {
    setBusy(true);
    void window.quill.restartServer(s.id).finally(() => setBusy(false));
  };
  return (
    <>
      <div className={`srv-row${open ? ' on' : ''}`}>
        <span className={`hf-lamp ${ex ? 'error' : s.status === 'starting' ? 'working' : 'done'}`} />
        <span className="srv-n">{s.name}</span>
        <span className={`srv-p${ex ? ' bad' : ''}`}>
          <Vfd text={String(s.port)} />
        </span>
        <span className="srv-c" title={s.command}>
          {s.command}
        </span>
        <span className={`srv-t${ex ? ' bad' : ''}`}>{ex ? `exited ${s.code ?? '?'}` : s.status === 'starting' ? 'starting' : ago(s.startedAt)}</span>
        <span className="srv-btns">
          {ex ? (
            <button className="rr-btn bad" disabled={busy} title="Start it again with the same command" onClick={restart}>
              {busy ? 'Starting' : 'Restart'}
            </button>
          ) : (
            <button className="rr-btn lit" title={`Open ${s.url}`} onClick={() => window.open(s.url)}>
              Open
            </button>
          )}
          <button className={`rr-btn${open ? ' on' : ''}`} aria-expanded={open} title="Its latest output" onClick={onLogs}>
            Logs
          </button>
          {ex ? (
            <button className="rr-btn" title="Remove it from the list" onClick={() => window.quill.stopServer(s.laneId, s.id)}>
              Dismiss
            </button>
          ) : (
            <button className="rr-btn" title="Stop it and everything it started" onClick={() => window.quill.stopServer(s.laneId, s.id)}>
              Stop
            </button>
          )}
        </span>
      </div>
      {open && (
        <div className="srv-open">
          <ServerLog id={s.id} live={!ex} rows={12} />
          <div className="srv-keys">
            <button className="rr-btn" title="The whole log file, in your editor" onClick={() => window.quill.openServerLog(s.id)}>
              Full log
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** The Servers screen (design S1, 2026-12-16), in the display style: a readout on top (running, crashed, outside,
 *  every port as an annunciator, a crashed one coral), then a rack per session with its servers, then the
 *  listeners on dev ports the app did not start. A crashed server opens on its log. */
export function ServersView() {
  const [o, setO] = useState<ServersOverview>();
  const [open, setOpen] = useState<string>();
  const opened = useRef(false);
  useEffect(() => {
    let gone = false;
    let t: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      window.quill.serversOverview().then(
        (x) => {
          if (gone) return;
          setO(x);
          // The first crashed server opens on its log, once.
          if (!opened.current) {
            opened.current = true;
            const bad = x.servers.find((s) => s.status === 'exited');
            if (bad) setOpen(bad.id);
          }
          t = setTimeout(load, 3000);
        },
        () => !gone && (t = setTimeout(load, 3000)),
      );
    void load();
    return () => {
      gone = true;
      if (t) clearTimeout(t);
    };
  }, []);
  if (!o) return <div className="srv-view"><div className="srv-none">Reading servers…</div></div>;
  const running = o.servers.filter((s) => s.status !== 'exited').length;
  const crashed = o.servers.length - running;
  const outside = o.found.filter((f) => !f.laneId);
  const groups = new Map<string, { servers: ServerRow[]; found: ServersOverview['found'] }>();
  for (const s of o.servers) (groups.get(s.laneId) ?? groups.set(s.laneId, { servers: [], found: [] }).get(s.laneId)!).servers.push(s);
  for (const f of o.found) if (f.laneId) (groups.get(f.laneId) ?? groups.set(f.laneId, { servers: [], found: [] }).get(f.laneId)!).found.push(f);
  const tilde = (p: string) => p.replace(/^[A-Za-z]:\\Users\\[^\\]+/, '~').replace(/\\/g, '/');
  const firstBad = o.servers.find((s) => s.status === 'exited');
  const ports = [...o.servers.map((s) => ({ port: s.port, bad: s.status === 'exited' })), ...o.found.map((f) => ({ port: f.port, bad: false }))].sort((a, b) => a.port - b.port);
  return (
    <div className="srv-view">
      <header className="srv-head">
        <BackToSessions />
        <span className="srv-title">Servers</span>
        <span className="srv-k">dev servers the app runs, by session</span>
      </header>
      <div className="srv-disp">
        <div className="srv-rd">
          <span className="srv-k">running</span>
          <Vfd text={String(running)} />
          <span className="srv-sub">{groups.size ? `across ${groups.size} ${groups.size === 1 ? 'session' : 'sessions'}` : 'none'}</span>
        </div>
        <div className={`srv-rd${crashed ? ' bad' : ''}`}>
          <span className="srv-k">crashed</span>
          <Vfd text={String(crashed)} />
          <span className="srv-sub">{firstBad ? `${o.lanes[firstBad.laneId]?.name ?? 'a session'} · ${firstBad.name} · exit ${firstBad.code ?? '?'}` : 'none'}</span>
        </div>
        <div className="srv-rd">
          <span className="srv-k">outside</span>
          <Vfd text={String(outside.length)} />
          <span className="srv-sub">not started by the app</span>
        </div>
        <div className="srv-ann" aria-label="Ports in use">
          {ports.map((p) => (
            <span key={p.port} className={p.bad ? 'err' : 'on'}>
              {p.port}
            </span>
          ))}
        </div>
      </div>
      {!o.servers.length && !o.found.length && <div className="srv-none">No dev servers are running. Ask a session to start one; it uses the dev_server tool.</div>}
      {[...groups].map(([laneId, g]) => {
        const l = o.lanes[laneId];
        const lamp = g.servers.some((s) => s.status === 'exited') ? 'error' : g.servers.some((s) => s.status === 'starting') ? 'working' : 'done';
        return (
          <section key={laneId} className="srv-rack">
            <span className={`hf-lamp ${lamp} srv-rlamp`} aria-hidden="true" />
            <span className="srv-rvt" aria-hidden="true">
              session
            </span>
            <div className="srv-rh">
              <b>{l?.name ?? 'Closed session'}</b>
              {l && (
                <span>
                  {tilde(l.root)}
                  {l.branch ? ` · ${l.branch}` : ''}
                </span>
              )}
              <span className="srv-grow" />
              {l && (
                <button className="rr-btn" title="Open this session" onClick={() => focusSession(laneId)}>
                  Open session
                </button>
              )}
            </div>
            {g.servers.map((s) => (
              <ServerLine key={s.id} s={s} open={open === s.id} onLogs={() => setOpen(open === s.id ? undefined : s.id)} />
            ))}
            {g.found.map((f) => (
              <FoundRow key={f.port} f={f} note="started in this session's shell" />
            ))}
          </section>
        );
      })}
      {outside.length > 0 && (
        <section className="srv-rack outside">
          <span className="hf-lamp off srv-rlamp" aria-hidden="true" />
          <span className="srv-rvt" aria-hidden="true">
            outside
          </span>
          <div className="srv-rh">
            <b>Not started by the app</b>
            <span>listening on dev ports</span>
          </div>
          {outside.map((f) => (
            <FoundRow key={f.port} f={f} note={`pid ${f.pid}`} />
          ))}
        </section>
      )}
    </div>
  );
}

function FoundRow({ f, note }: { f: ServersOverview['found'][number]; note: string }) {
  const url = `http://localhost:${f.port}`;
  return (
    <div className="srv-row found">
      <span className="hf-lamp off" />
      <span className="srv-n">{f.process}</span>
      <span className="srv-p">
        <Vfd text={String(f.port)} />
      </span>
      <span className="srv-c">{note}</span>
      <span className="srv-t" />
      <span className="srv-btns">
        <button className="rr-btn" title={`Open ${url}`} onClick={() => window.open(url)}>
          Open
        </button>
      </span>
    </div>
  );
}
