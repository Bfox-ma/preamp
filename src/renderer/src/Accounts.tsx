import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '@xterm/xterm/css/xterm.css';
import { ACCOUNT_COLORS, ACCOUNT_GRADIENTS, APP_NAME, colorCss, colorSolid, colorStops } from '../../core/app';
import { Ladder, Modal, ModalClose, Ro, Vfd } from './ui';
import { useTick } from './Agents';
import type { LanesWire } from '../../main/index';
import type { LimitPace } from '../../main/usage';
import { shortAccount, resetsPhrase } from './common';
import { AccountMark, Ico } from './icons';
import { WordsSettings } from './WordsSettings';
import { termTheme, ThemeSettings } from './Themes';
import { getDense, setDense, getTurnTimes, setTurnTimes, getNowHeader, setNowHeader } from './viewPrefs';
import { getWrap, setWrap } from './ui';
import { getDiffLayout, setDiffLayout } from './Files';
import { getVim, toggleVim } from './Composer';
import { store } from './common';
import { openAgentLogin } from './GhLogin';

/*
 * Plan limits and accounts (docs/systems/accounts-and-limits.md): the title bar's limit ladders
 * (`LimitsReadout`), and the accounts dialog (`Settings`, `AccountName`).
 */

// ---------------------------------------------------------------- plan limits (title bar)

export type Limits = LanesWire['limitsByAccount'][string];
/** Every account with limits to show: the Claude ones, then the Codex and Antigravity logins when signed in. */
export const limitAccounts = (L: Pick<LanesWire, 'accounts' | 'codexAccount' | 'agyAccount'>) => [...L.accounts, ...(L.codexAccount ? [L.codexAccount] : []), ...(L.agyAccount ? [L.agyAccount] : [])];
/** Two rings: the outer one the 5-hour window (warm and hot past 75% and 90%), the inner one the week. */
function LimitGauge({ five, week, initial }: { five?: number; week?: number; initial?: string }) {
  const arc = (r: number, pct: number | undefined) => {
    const c = 2 * Math.PI * r;
    const p = Math.max(0, Math.min(100, pct ?? 0));
    return { strokeDasharray: `${(p / 100) * c} ${c}` };
  };
  const tone = five === undefined ? '' : five >= 90 ? ' hot' : five >= 75 ? ' warm' : '';
  return (
    <svg className={`lg-gauge${tone}`} width="20" height="20" viewBox="0 0 26 26" aria-hidden="true">
      <circle className="lg-track" cx="13" cy="13" r="11" strokeWidth="2.5" />
      {five !== undefined && five > 0 && <circle className="lg-five" cx="13" cy="13" r="11" strokeWidth="2.5" style={arc(11, five)} />}
      <circle className="lg-track" cx="13" cy="13" r="6.5" strokeWidth="1.5" />
      {week !== undefined && week > 0 && <circle className="lg-week" cx="13" cy="13" r="6.5" strokeWidth="1.5" style={arc(6.5, week)} />}
      {initial && (
        <text className="lg-initial" x="13" y="13" transform="rotate(90 13 13)" textAnchor="middle" dominantBaseline="central">
          {initial}
        </text>
      )}
    </svg>
  );
}

/** Per account: a two-ring gauge (5-hour outside, week inside), its name, the 5-hour % and time left, and the
 *  week's %. A window whose reset has passed shows '-' (and the account dims when it's the 5-hour one). Ticks
 *  each minute; the full numbers are in the tooltip. */
/**
 * The accounts on one scale (title bar design X1, 2026-12-11): 0 to 100 with ticks; each account in its colour, its
 * 5-hour reading a tick above the line and its weekly one a shorter tick below; the focused session's account
 * glows. No initials: the colour is the account, and a tick's tooltip names it with both readings and their resets.
 * A reading whose window has reset (or that is missing) has no tick. A click opens the accounts.
 */
/** The limit scale's hover card (design H1, 2026-12-11), a display rack: a band per account with its 5-hour figure
 *  on the VFD, its meter in the account colour running faintly on to where this pace lands by the reset (usage.ts
 *  limitPace), the week under it, a countdown to the reset with its time, and the sessions running on it; along the
 *  foot, annunciators for what matters (an account near its limit, the one with the most room). */
function LimitCard({ L, shown, cur, at }: { L: LanesWire; shown: LanesWire['accounts']; cur?: string; at: DOMRect }) {
  useTick(true, 1000);
  const [pace, setPace] = useState<Record<string, LimitPace>>({});
  useEffect(() => {
    window.quill.limitPace().then(setPace, () => {});
  }, []);
  const live = (w?: Limits[string]) => (w && !(w.resetsAt && w.resetsAt * 1000 <= Date.now()) ? w : undefined);
  const N = 30;
  const meter = (pct: number | undefined, col: string, ghost?: number) => (
    <span className="lc-segs" aria-hidden="true">
      {Array.from({ length: N }, (_, i) => {
        const p = ((i + 1) / N) * 100;
        const on = pct !== undefined && p <= Math.max(pct, pct > 0 ? 100 / N : 0);
        const g = !on && ghost !== undefined && p <= ghost;
        return <i key={i} className={g ? 'g' : undefined} style={on || g ? { background: col, boxShadow: on ? `0 0 4px ${col}` : undefined } : undefined} />;
      })}
    </span>
  );
  const left = (sec?: number) => {
    if (!sec) return '-';
    const m = Math.max(0, Math.round((sec * 1000 - Date.now()) / 60_000));
    return m >= 1440 ? `${Math.round(m / 1440)}d` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  };
  const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const rows = shown.map((a) => {
    const f = live(L.limitsByAccount[a.id]?.five_hour);
    const w = live(L.limitsByAccount[a.id]?.seven_day);
    return { a, f, w, p: pace[a.id], sessions: L.lanes.filter((l) => l.accountId === a.id).length };
  });
  const near = rows.filter((r) => r.f && (r.f.pct >= 85 || (r.p && r.p.pace > 100)));
  // Has room = somewhere a session could move, so a Claude account (auto-switching stays among Claude accounts).
  const roomy = rows.filter((r) => !r.a.kind && r.f && r.f.pct < 40 && !(r.p && r.p.pace > 90)).sort((x, y) => x.f!.pct - y.f!.pct)[0];
  return createPortal(
    <div className="lc-card" role="tooltip" style={{ top: at.bottom + 6, right: Math.max(8, window.innerWidth - at.right) }}>
      <span className="lc-lamp" aria-hidden="true" />
      <span className="lc-vt" aria-hidden="true">limits</span>
      {rows.map(({ a, f, w, p, sessions }) => {
        const col = colorSolid(a.color) ?? 'var(--ink-1)';
        const mine = a.id === cur;
        return (
          <div key={a.id} className={`lc-acct${mine ? ' cur' : ''}`}>
            <div className="lc-head">
              <AccountMark kind={a.kind} color={a.color ?? col} size={12} glow={mine} />
              <b>{shortAccount(a.label)}</b>
              {mine && <span className="lc-tag">this session</span>}
              <span className="lc-sess">
                {Array.from({ length: Math.min(sessions, 6) }, (_, i) => (
                  <i key={i} style={{ background: col }} />
                ))}
                {sessions} {sessions === 1 ? 'session' : 'sessions'}
              </span>
            </div>
            <div className="lc-band">
              <div className="lc-big">{f ? <Vfd text={`${Math.round(f.pct)}%`} /> : <span className="lc-dash">-</span>}</div>
              <div className="lc-meters">
                <div className="lc-lbl">
                  <span>5 hours</span>
                  {p && f ? <span className={p.pace > 100 ? 'warn' : undefined}>{p.pace > 100 ? `runs out ${p.outAt ? clock(p.outAt) : 'before the reset'}` : `pace ${p.pace}% by reset`}</span> : <span />}
                </div>
                {meter(f?.pct, col, p && f ? Math.min(100, p.pace) : undefined)}
                <div className="lc-lbl">
                  <span>week</span>
                  <span>{w ? `${Math.round(w.pct)}%${w.resetsAt ? ` · ${resetsPhrase(w.resetsAt)}` : ''}` : 'no reading'}</span>
                </div>
                {meter(w?.pct, col)}
              </div>
              <div className="lc-reset">
                <span className="lc-k">resets in</span>
                <div className="lc-cd">{f?.resetsAt ? <Vfd text={left(f.resetsAt)} /> : <span className="lc-dash">-</span>}</div>
                {f?.resetsAt ? <span className="lc-t">at {clock(f.resetsAt * 1000)}</span> : null}
              </div>
            </div>
          </div>
        );
      })}
      <div className="lc-ann" aria-hidden="true">
        <span className="on">
          {rows.length} {rows.length === 1 ? 'account' : 'accounts'}
        </span>
        {near.map((r) => (
          <span key={r.a.id} className="warn">
            {shortAccount(r.a.label)} near limit
          </span>
        ))}
        {roomy && near.length > 0 && <span className="on">{shortAccount(roomy.a.label)} has room</span>}
        <span className="lc-legend">tall tick 5h · short tick week · glow this session</span>
      </div>
    </div>,
    document.body,
  );
}

function LimitScale({ L, shown, cur, onOpen }: { L: LanesWire; shown: LanesWire['accounts']; cur?: string; onOpen: () => void }) {
  const W = 220;
  const btn = useRef<HTMLButtonElement>(null);
  const [hover, setHover] = useState<DOMRect | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const enter = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => btn.current && setHover(btn.current.getBoundingClientRect()), 250);
  };
  const leave = () => {
    clearTimeout(timer.current);
    setHover(null);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  const live = (w?: Limits[string]) => (w && !(w.resetsAt && w.resetsAt * 1000 <= Date.now()) ? w : undefined);
  const x = (pct: number) => (Math.min(100, Math.max(0, pct)) / 100) * W;
  return (
    <button ref={btn} className="lsc" onClick={onOpen} onMouseEnter={enter} onMouseLeave={leave} aria-label="Plan limits: click for accounts">
      <span className="lsc-k">
        5h
        <br />
        wk
      </span>
      <span className="lsc-track" style={{ width: W }}>
        <span className="lsc-line" />
        {Array.from({ length: 11 }, (_, i) => (
          <span key={i} className={`lsc-tick${i % 5 ? ' m' : ''}`} style={{ left: (i / 10) * W }} />
        ))}
        <span className="lsc-n" style={{ left: 0 }}>0</span>
        <span className="lsc-n" style={{ left: W / 2 }}>50</span>
        <span className="lsc-n" style={{ left: W }}>100</span>
        {shown.map((a) => {
          const f = live(L.limitsByAccount[a.id]?.five_hour);
          const w = live(L.limitsByAccount[a.id]?.seven_day);
          if (!f && !w) return null;
          const name = shortAccount(a.label);
          const tip = [
            name,
            f ? `5-hour ${Math.round(f.pct)}%${f.resetsAt ? `, ${resetsPhrase(f.resetsAt)}` : ''}` : '5-hour -',
            w ? `weekly ${Math.round(w.pct)}%${w.resetsAt ? `, ${resetsPhrase(w.resetsAt)}` : ''}` : 'weekly -',
            a.id === cur ? 'this session' : '',
          ].filter(Boolean).join(' - ');
          const st = { ['--c' as string]: colorSolid(a.color) ?? 'var(--ink-1)' };
          const c = `lsc-pt${a.id === cur ? ' cur' : ''}`;
          return (
            <React.Fragment key={a.id}>
              {f && <span className={`${c} up`} style={{ ...st, left: x(f.pct) }} aria-label={tip} />}
              {w && <span className={`${c} down`} style={{ ...st, left: x(w.pct) }} aria-label={tip} />}
            </React.Fragment>
          );
        })}
      </span>
      {hover && <LimitCard L={L} shown={shown} cur={cur} at={hover} />}
    </button>
  );
}

export function LimitsReadout({ L, onOpen }: { L: LanesWire; onOpen: () => void }) {
  useTick(true, 60_000);
  const withData = limitAccounts(L).filter((a) => Object.keys(L.limitsByAccount[a.id] ?? {}).length);
  // The account the focused session runs on glows on the scale.
  const cur = L.lanes.find((l) => l.id === L.focused)?.accountId ?? L.defaultAccountId;
  const shown = [...withData.filter((a) => a.id === cur), ...withData.filter((a) => a.id !== cur)].slice(0, 8);
  const [syncing, setSyncing] = useState(false);
  const sync = () => {
    if (syncing) return;
    setSyncing(true);
    void window.quill.syncUsage().finally(() => setSyncing(false));
  };
  return (
    <div className="limits no-drag" aria-label="Plan limits">
      {/* First, not last: .limits clips its overflow, and with three accounts the end is cut off. */}
      <button className={`icon-btn limit-sync${syncing ? ' on' : ''}`} onClick={sync} disabled={syncing} title={syncing ? 'Syncing usage...' : 'Sync usage for every account (sends each saved account a one-word message)'} aria-label="Sync usage">
        <Ico n="sync" />
      </button>
      {shown.length > 0 && <LimitScale L={L} shown={shown} cur={cur} onOpen={onOpen} />}
      {withData.length > shown.length && (
        <button className="limit more" onClick={onOpen} title={`${withData.length - shown.length} more ${withData.length - shown.length === 1 ? 'account' : 'accounts'} - click for accounts`}>
          +{withData.length - shown.length}
        </button>
      )}
      {shown.length === 0 && (
        <button className="limit dim" onClick={onOpen} title="Click for accounts">Limits after first reply</button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- settings & accounts

/** Click the name to rename it (saved accounts only; the Claude Code login is named by its email). */
function AccountName({ id, label, canRename }: { id: string; label: string; canRename: boolean }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(label);
  if (!canRename) return <span className="name" title="Your Claude Code login">{label}</span>;
  if (!editing)
    return (
      <button className="name name-btn" title="Click to rename" onClick={() => { setV(label); setEditing(true); }}>
        {label}
      </button>
    );
  const done = (save: boolean) => {
    setEditing(false);
    if (save && v.trim() && v.trim() !== label) window.quill.renameAccount(id, v.trim());
  };
  return (
    <input
      className="field name-edit"
      aria-label="Account name"
      data-own-esc=""
      autoFocus
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => done(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') done(true);
        else if (e.key === 'Escape') {
          e.preventDefault();
          done(false);
        }
      }}
    />
  );
}

export type SettingsTab = 'accounts' | 'appearance' | 'chat';
const SETTINGS_PAGES: { id: SettingsTab; icon: 'agents' | 'palette' | 'list'; label: string; sub: string; desc: string }[] = [
  { id: 'accounts', icon: 'agents', label: 'Accounts', sub: 'Subscriptions, limits', desc: 'Claude subscriptions for your sessions, the Codex and Antigravity logins, and their 5-hour and weekly limits.' },
  { id: 'appearance', icon: 'palette', label: 'Appearance', sub: 'Chassis, display, glow', desc: 'The panels, the display\'s colours and its glow. A click switches at once; remembered on this computer.' },
  { id: 'chat', icon: 'list', label: 'Chat', sub: 'Transcript, diffs, prompt, words', desc: 'How the chat draws (the transcript, diffs and the prompt) and the words it uses while the agent works. Saved on this computer.' },
];
/** The app's Settings: Accounts, Appearance, Chat (with the working and turn-line words). 1-3 switch pages; Esc or x closes. */
export function Settings({ L, onClose, tab: first = 'accounts' }: { L: LanesWire; onClose: () => void; tab?: SettingsTab }) {
  const [tab, setTab] = useState<SettingsTab>(first);
  const page = SETTINGS_PAGES.find((p) => p.id === tab)!;
  return (
    <Modal label="Settings" onClose={onClose} className="set-win">
      <div
        className="set"
        onKeyDown={(e) => {
          // 1-3 switch pages (outside text fields).
          const t = e.target as HTMLElement;
          if (e.ctrlKey || e.altKey || e.metaKey || t.closest('input, textarea, [contenteditable="true"]')) return;
          const p = SETTINGS_PAGES[Number(e.key) - 1];
          if (p) {
            e.preventDefault();
            setTab(p.id);
          }
        }}
      >
        <nav className="set-nav" role="tablist" aria-label="Settings sections" aria-orientation="vertical">
          <div className="set-nav-head hf-label">Settings</div>
          {SETTINGS_PAGES.map((p, i) => (
            <button key={p.id} role="tab" aria-selected={tab === p.id} data-autofocus={tab === p.id || undefined} className={`set-nav-item${tab === p.id ? ' on' : ''}`} onClick={() => setTab(p.id)}>
              <Ico n={p.icon} />
              <span className="set-nav-n" aria-hidden="true">{i + 1}</span>
              <span className="set-nav-text">
                <span className="set-nav-label">{p.label}</span>
                <span className="set-nav-sub">{p.sub}</span>
              </span>
            </button>
          ))}
          <div className="set-nav-foot" aria-hidden="true">
            <kbd>Ctrl ,</kbd> opens
          </div>
        </nav>
        <div className="set-page" role="tabpanel" aria-label={page.label}>
          <header className="set-page-head">
            <div>
              <h2>{page.label}</h2>
              <p>{page.desc}</p>
            </div>
            <ModalClose onClose={onClose} />
          </header>
          <div className="set-page-body">{tab === 'appearance' ? <ThemeSettings /> : tab === 'chat' ? (
            <>
              <ChatSettings />
              <section className="cs-words" aria-label="Words">
                <div className="cs-sec-h">Words</div>
                <WordsSettings />
              </section>
            </>
          ) : <AccountsBody L={L} />}</div>
        </div>
      </div>
    </Modal>
  );
}

/** A limit as a short glowing bar and its percent (coral from 70%), for the accounts sheet (design S3). */
function AcctMeter({ pct, title }: { pct?: number; title?: string }) {
  const p = pct === undefined ? undefined : Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <span className={`acct-meter${p !== undefined && p >= 70 ? ' hot' : ''}`} title={title}>
      <span className="acct-tr">{p !== undefined && <i style={{ width: `${p}%` }} />}</span>
      <span className="acct-pc">{p === undefined ? 'n/a' : `${p}%`}</span>
    </span>
  );
}

/** The accounts sheet's display (design S3): who new sessions use, the busiest 5-hour window, sessions, a lamp per account. */
function AccountsReadout({ L }: { L: LanesWire }) {
  const all = limitAccounts(L);
  const def = all.find((a) => a.id === L.defaultAccountId);
  const busiest = all
    .map((a) => ({ a, lim: L.limitsByAccount[a.id]?.five_hour }))
    .filter((x) => x.lim)
    .sort((x, y) => y.lim!.pct - x.lim!.pct)[0];
  const resets = busiest?.lim?.resetsAt && busiest.lim.resetsAt * 1000 > Date.now() ? resetsPhrase(busiest.lim.resetsAt) : '';
  const sessions = L.lanes.filter((l) => l.accountId).length;
  return (
    <div className="acct-ro">
      <span className="acct-rd">
        <span className="hf-label">new sessions use</span>
        <span className="acct-rd-name">
          {def && <AccountMark kind={def.kind} color={def.color} size={13} />}
          {def ? shortAccount(def.label) : 'your Claude Code login'}
        </span>
        <span className="acct-rd-sub">{def?.id === 'default' ? 'the CLI sign-in' : def?.kind ? def.kind : 'token, 1 year'}</span>
      </span>
      <span className={`acct-rd${busiest && busiest.lim!.pct >= 70 ? ' hot' : ''}`}>
        <span className="hf-label">most used 5h</span>
        <Vfd text={busiest ? String(Math.round(busiest.lim!.pct)) : '-'} />
        <span className="acct-rd-sub">{busiest ? [shortAccount(busiest.a.label), resets].filter(Boolean).join(' · ') : 'no limits read yet'}</span>
      </span>
      <span className="acct-rd">
        <span className="hf-label">sessions</span>
        <Vfd text={String(sessions)} />
        <span className="acct-rd-sub">across {all.length} {all.length === 1 ? 'account' : 'accounts'}</span>
      </span>
      <span className="acct-ann">
        {all.map((a) => {
          const p = L.limitsByAccount[a.id]?.five_hour?.pct;
          return (
            <span key={a.id} className={p === undefined ? '' : p >= 70 ? 'hot' : 'on'}>
              {shortAccount(a.label)}
            </span>
          );
        })}
      </span>
    </div>
  );
}

function AccountsBody({ L }: { L: LanesWire }) {
  const [token, setToken] = useState('');
  const [label, setLabel] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState('');
  /** Remove is two clicks: the first arms 'Confirm remove' for 3s. */
  const [arming, setArming] = useState('');
  /** The account whose colour palette is open under its row. */
  const [colorFor, setColorFor] = useState('');
  useEffect(() => {
    if (!arming) return;
    const t = setTimeout(() => setArming(''), 3000);
    return () => clearTimeout(t);
  }, [arming]);
  const save = async () => {
    if (!token.trim() || checking) return;
    setChecking(true);
    setError('');
    try {
      const r = await window.quill.addAccount(token, label);
      if (r.ok) {
        setToken('');
        setLabel('');
        setAdded(r.account.label);
      } else setError(r.error);
    } catch (e) {
      setError(String((e as Error)?.message ?? e));
    } finally {
      setChecking(false);
    }
  };
  const onEnter = (e: React.KeyboardEvent) => e.key === 'Enter' && void save();
  return (
    <>
      <AccountsReadout L={L} />
      <section className="acct-sheet" aria-label="Accounts">
        <div className="acct-sh-head">
          <span className="acct-sh-t">Accounts</span>
          <span className="acct-sh-dim">click a colour square to change it, a name to rename it</span>
        </div>
        <div className="acct-row acct-row-h" aria-hidden="true">
          <span />
          <span />
          <span className="hf-label">account</span>
          <span className="hf-label">kind</span>
          <span className="hf-label">5 hours</span>
          <span className="hf-label">week</span>
          <span className="hf-label">sessions</span>
          <span />
        </div>
        {limitAccounts(L).map((a) => {
          const lim = L.limitsByAccount[a.id];
          const codex = !!a.kind;
          const isDefault = a.id === L.defaultAccountId;
          const n = L.lanes.filter((l) => l.accountId === a.id).length;
          const five = lim?.five_hour?.resetsAt && lim.five_hour.resetsAt * 1000 > Date.now() ? lim.five_hour.resetsAt : 0;
          const plan = a.plan ? `${a.plan.charAt(0).toUpperCase()}${a.plan.slice(1)} plan` : '';
          const kind = isDefault ? 'default' : a.kind ? a.kind : a.id === 'default' ? 'login' : 'token';
          return (
            <React.Fragment key={a.id}>
              <div className="acct-row">
                <AccountMark kind={a.kind} color={a.color} size={13} />
                <button
                  className={`acct-sq${colorFor === a.id ? ' on' : ''}`}
                  style={{ background: colorCss(a.color) }}
                  title="Change its colour"
                  aria-label={`Colour for ${shortAccount(a.label)}`}
                  aria-expanded={colorFor === a.id}
                  onClick={() => setColorFor((x) => (x === a.id ? '' : a.id))}
                />
                <span className="acct-id">
                  <AccountName key={a.label} id={a.id} label={shortAccount(a.label)} canRename={codex || a.id !== 'default' || !!a.email} />
                  <span className="who ellipsis">
                    {[a.email, plan, a.kind === 'codex' ? 'codex login' : a.kind === 'antigravity' ? 'agy login, Gemini and Claude/GPT limits (the busier shown)' : a.id === 'default' ? "the CLI's own sign-in" : ''].filter(Boolean).join(' · ') || 'checking...'}
                  </span>
                </span>
                <span>
                  <span className={`acct-kind${isDefault ? ' def' : ''}`} title={isDefault ? 'New sessions use this account' : undefined}>
                    {kind}
                  </span>
                </span>
                <AcctMeter pct={lim?.five_hour?.pct} title={five > 0 ? resetsPhrase(five) : undefined} />
                <AcctMeter pct={lim?.seven_day?.pct} />
                <span className="acct-n">{n}</span>
                <span className="acct-keys">
                  {!isDefault && !codex && (
                    <button className="btn" title="Use for new sessions" onClick={() => window.quill.setDefaultAccount(a.id)}>
                      Default
                    </button>
                  )}
                  {a.id !== 'default' && !codex && (
                    <button
                      className="btn danger"
                      title={arming === a.id ? 'Its sessions move to your Claude Code login' : 'Remove this account'}
                      onClick={() => {
                        if (arming !== a.id) return setArming(a.id);
                        setArming('');
                        window.quill.removeAccount(a.id);
                      }}
                    >
                      {arming === a.id ? 'Confirm' : 'Remove'}
                    </button>
                  )}
                </span>
              </div>
              {colorFor === a.id && (() => {
                const stops = colorStops(a.color);
                const isCustomSolid = !!a.color && stops.length === 1 && !ACCOUNT_COLORS.some(([, h]) => h === a.color);
                const isCustomGrad = !!a.color && stops.length > 1 && !ACCOUNT_GRADIENTS.some(([, g]) => g === a.color);
                const gFrom = stops[0] ?? '#6fa8ff';
                const gTo = stops[stops.length - 1] ?? '#c58ad8';
                return (
                  <div className="acct-colors" role="radiogroup" aria-label={`Colour for ${shortAccount(a.label)}`}>
                    {ACCOUNT_COLORS.map(([name, hex]) => (
                      <button
                        key={hex}
                        role="radio"
                        aria-checked={a.color === hex}
                        aria-label={name}
                        title={name}
                        className={`acct-swatch${a.color === hex ? ' on' : ''}`}
                        style={{ background: hex, color: hex }}
                        onClick={() => {
                          window.quill.setAccountColor(a.id, hex);
                          setColorFor('');
                        }}
                      />
                    ))}
                    <label
                      className={`acct-swatch acct-custom${isCustomSolid ? ' on' : ''}`}
                      title="Any solid colour"
                      style={isCustomSolid ? { background: a.color, color: a.color } : undefined}
                    >
                      +
                      <input type="color" aria-label="Any solid colour" value={gFrom} onChange={(e) => window.quill.setAccountColor(a.id, e.currentTarget.value)} />
                    </label>
                    <div className="acct-grad-row">
                      <span className="hf-label">Gradient</span>
                      {ACCOUNT_GRADIENTS.map(([name, grad]) => (
                        <button
                          key={grad}
                          role="radio"
                          aria-checked={a.color === grad}
                          aria-label={`${name} gradient`}
                          title={`${name} gradient`}
                          className={`acct-swatch${a.color === grad ? ' on' : ''}`}
                          style={{ background: colorCss(grad), color: colorSolid(grad) }}
                          onClick={() => {
                            window.quill.setAccountColor(a.id, grad);
                            setColorFor('');
                          }}
                        />
                      ))}
                      <span className={`acct-grad-custom${isCustomGrad ? ' on' : ''}`} title="Custom 2-colour gradient">
                        <input
                          type="color"
                          aria-label="Gradient start colour"
                          value={gFrom}
                          onChange={(e) => window.quill.setAccountColor(a.id, `grad:${e.currentTarget.value},${gTo}`)}
                        />
                        <span className="acct-grad-sep" aria-hidden="true">{'→'}</span>
                        <input
                          type="color"
                          aria-label="Gradient end colour"
                          value={gTo}
                          onChange={(e) => window.quill.setAccountColor(a.id, `grad:${gFrom},${e.currentTarget.value}`)}
                        />
                      </span>
                    </div>
                  </div>
                );
              })()}
            </React.Fragment>
          );
        })}
      </section>
      <SwitchOrder L={L} />
      <div className="acct-add" data-label="Add">
        <span className="lbl">Add an account</span>
        <div className="acct-add-intro">
          Sign in once and {APP_NAME} keeps a one-year token for that account (encrypted on this PC). It is how sessions sign in;
          your Claude Code login stays as the fallback.
        </div>
        <TokenSignIn />
        <details className="acct-paste">
          <summary>Or paste a token</summary>
          <div className="form-wide" style={{ marginTop: 8 }}>
            <input className="field" style={{ flex: '2 1 220px' }} type="password" placeholder="sk-ant-oat01-..." aria-label="Token" value={token} onChange={(e) => setToken(e.target.value)} onKeyDown={onEnter} />
            <input className="field" style={{ flex: '1 1 140px' }} placeholder="name (optional)" aria-label="Account name" value={label} onChange={(e) => setLabel(e.target.value)} onKeyDown={onEnter} />
            <button className="btn lg accent" disabled={!token.trim() || checking} onClick={save}>{checking ? 'Checking...' : 'Save'}</button>
          </div>
          {error && <div className="err" style={{ marginTop: 8, fontSize: 13 }}>{error}</div>}
          {added && <div className="ok" style={{ marginTop: 8, fontSize: 13 }}>Saved {added}.</div>}
        </details>
      </div>
      <div className="acct-add" data-label="Agents">
        <span className="lbl">Other agents</span>
        <div className="acct-add-intro">
          Codex (OpenAI) and Antigravity (Google) sign in with their own CLI and keep their own login. Signed in, each is in the prompt's account
          picker: a session on it runs that agent.
        </div>
        <div className="acct-agents">
          <button className="btn lg" onClick={() => openAgentLogin('codex')}>
            {L.codexAccount ? 'Sign in to Codex again' : 'Sign in to Codex'}
          </button>
          <button className="btn lg" onClick={() => openAgentLogin('antigravity')}>
            {L.agyAccount ? 'Sign in to Antigravity again' : 'Sign in to Antigravity'}
          </button>
        </div>
      </div>
      <Secrets />
    </>
  );
}

/** Saved secrets (ADR 0036): names only. A value goes to main once and never comes back here. */
function Secrets() {
  const [names, setNames] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [arming, setArming] = useState('');
  const load = () => void window.quill.secretNames().then(setNames, () => {});
  useEffect(load, []);
  useEffect(() => {
    if (!arming) return;
    const t = setTimeout(() => setArming(''), 3000);
    return () => clearTimeout(t);
  }, [arming]);
  const done = (r: { ok: boolean; error?: string }) => (setError(r.ok ? '' : r.error ?? 'It could not be saved.'), load(), r.ok);
  const save = async () => {
    if (!name.trim() || !value) return;
    if (done(await window.quill.secretSave(name, value))) (setName(''), setValue(''));
  };
  const onEnter = (e: React.KeyboardEvent) => e.key === 'Enter' && void save();
  const replaces = names.some((n) => n.toUpperCase() === name.trim().toUpperCase());
  return (
    <div className="acct-add" data-label="Secrets">
      <span className="lbl">Secrets</span>
      <div className="acct-add-intro">
        Database URLs and API keys, encrypted on this PC. An agent asks for one by name, you allow it in the chat, and the servers it starts and your own ! commands
        get it until that session closes. The value is never shown again, and it is hidden in what those commands print.
      </div>
      {names.map((n) => (
        <div key={n} className="acct-srow">
          <span className="acct-secret">{n}</span>
          <button
            className="btn ghost"
            onClick={() => {
              if (arming !== n) return setArming(n);
              setArming('');
              void window.quill.secretRemove(n).then(done);
            }}
          >
            {arming === n ? 'Confirm remove' : 'Remove'}
          </button>
        </div>
      ))}
      <div className="form-wide" style={{ marginTop: 8 }}>
        <input className="field" style={{ flex: '1 1 160px' }} placeholder="DATABASE_URL" aria-label="Secret name" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter} />
        <input className="field" style={{ flex: '2 1 220px' }} type="password" autoComplete="off" placeholder="value" aria-label="Secret value" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={onEnter} />
        <button className="btn lg accent" disabled={!name.trim() || !value} onClick={() => void save()}>{replaces ? 'Replace' : 'Save'}</button>
      </div>
      {error && <div className="err" style={{ marginTop: 8, fontSize: 13 }}>{error}</div>}
    </div>
  );
}

/** Sign in with Claude (2026-12-17): runs claude setup-token in a small terminal right here; the browser opens for
 *  the sign-in, and the one-year token it prints is spotted and saved, no copying. */
function TokenSignIn() {
  const [on, setOn] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>();
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on || !host.current) return;
    let term: import('@xterm/xterm').Terminal | undefined;
    let off = () => {};
    let gone = false;
    void import('@xterm/xterm').then(({ Terminal }) => {
      if (gone || !host.current) return;
      const mono = getComputedStyle(host.current).getPropertyValue('--mono').trim() || 'Consolas, monospace';
      term = new Terminal({ fontFamily: mono, fontSize: 12, rows: 12, cols: 96, theme: termTheme(host.current) });
      term.open(host.current);
      term.onData((d) => window.quill.setupTokenInput(d));
      off = window.quill.onSetupToken(
        (d) => term?.write(d),
        (r) => {
          setMsg(r.ok ? { ok: true, text: `Saved ${r.label}. New sessions sign in with it.` } : { ok: false, text: r.error ?? 'Sign-in failed.' });
          setTimeout(() => setOn(false), r.ok ? 1200 : 4000);
        },
      );
      window.quill.setupTokenStart(term.cols, term.rows);
      term.focus();
    });
    return () => {
      gone = true;
      off();
      window.quill.setupTokenStop();
      term?.dispose();
    };
  }, [on]);
  return (
    <div className="acct-signin">
      {!on ? (
        <button className="btn lg accent" onClick={() => (setMsg(undefined), setOn(true))}>
          Sign in with Claude
        </button>
      ) : (
        <>
          <div className="acct-signin-note">Your browser opens to sign in. Pick the account to add; this window spots the token when it appears.</div>
          <div ref={host} className="acct-signin-term" onKeyDown={(e) => e.stopPropagation()} />
          <button className="btn" onClick={() => setOn(false)}>
            Cancel
          </button>
        </>
      )}
      {msg && <div className={msg.ok ? 'ok' : 'err'} style={{ marginTop: 8, fontSize: 13 }}>{msg.text}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- Settings > Chat (design W1)

const FOLLOW_KEY = 'quill.followEdits';
type ChatPrefs = { dense: boolean; times: boolean; now: boolean; wrap: boolean; layout: 'split' | 'unified'; follow: boolean; vim: boolean };
const readChat = (): ChatPrefs => ({ dense: getDense(), times: getTurnTimes(), now: getNowHeader(), wrap: getWrap(), layout: getDiffLayout(), follow: store.get(FOLLOW_KEY, '0') === '1', vim: getVim() });

/** The chat's view preferences in one place (they are also on the View menu and their keys), with a live preview. */
function ChatSettings() {
  const [p, setP] = useState<ChatPrefs>(readChat);
  const flip = (k: keyof ChatPrefs, run: (v: boolean) => void) => () => {
    const v = !p[k];
    run(v);
    setP(readChat());
  };
  const Switch = ({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) => (
    <button className={`cs-sw${on ? ' on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={onClick}>
      <span className={on ? undefined : 'lit'}>off</span>
      <span className={on ? 'lit' : undefined}>on</span>
    </button>
  );
  const Row = ({ name, desc, k, on, children }: { name: string; desc: string; k?: string; on: boolean; children: React.ReactNode }) => (
    <div className="cs-row">
      <span className={`cs-lamp${on ? ' on' : ''}`} aria-hidden="true" />
      <div className="cs-text">
        <span className="cs-name">{name}</span>
        <span className="cs-desc">{desc}</span>
      </div>
      {k && <kbd className="cs-key">{k}</kbd>}
      {children}
    </div>
  );
  return (
    <div className="cs">
      <div className="cs-secs">
        <section className="cs-sec" aria-label="Transcript">
          <div className="cs-sec-h">Transcript</div>
          <Row on={p.dense} name="Dense transcript" desc="Tighter rows; tool steps on one line each." k="Ctrl Shift D">
            <Switch on={p.dense} label="Dense transcript" onClick={flip('dense', setDense)} />
          </Row>
          <Row on={p.times} name="Turn times" desc="The send time on your messages and the time each turn took.">
            <Switch on={p.times} label="Turn times" onClick={flip('times', setTurnTimes)} />
          </Row>
          <Row on={p.now} name="Now header" desc="While Claude works, what it is doing pinned at the top of the chat.">
            <Switch on={p.now} label="Now header" onClick={flip('now', setNowHeader)} />
          </Row>
          <Row on={p.wrap} name="Wrap long lines" desc="Long lines of code and output wrap instead of scrolling sideways." k="Alt Z">
            <Switch on={p.wrap} label="Wrap long lines" onClick={flip('wrap', setWrap)} />
          </Row>
        </section>
        <section className="cs-sec" aria-label="Diffs">
          <div className="cs-sec-h">Diffs</div>
          <Row on={p.layout === 'split'} name="Diff layout" desc="How changes are drawn in the Changes tab (diffs opened from now on).">
            <span className="seg cs-seg cs-keys">
              {(['unified', 'split'] as const).map((v) => (
                <button key={v} className={p.layout === v ? 'on' : ''} onClick={() => (setDiffLayout(v), setP(readChat()))}>
                  {v === 'split' ? 'Side by side' : 'Unified'}
                </button>
              ))}
            </span>
          </Row>
          <Row on={p.follow} name="Follow edits" desc="Each file Claude edits opens beside the chat with the change landing (for sessions without their own choice)." k="Ctrl Shift F">
            <Switch on={p.follow} label="Follow edits" onClick={flip('follow', (v) => store.set(FOLLOW_KEY, v ? '1' : '0'))} />
          </Row>
        </section>
        <section className="cs-sec" aria-label="Prompt">
          <div className="cs-sec-h">Prompt</div>
          <Row on={p.vim} name="Vim keys" desc="Normal / insert modes in the prompt, as Claude Code's /vim." k="/vim">
            <Switch on={p.vim} label="Vim keys" onClick={() => (toggleVim(), setP(readChat()))} />
          </Row>
        </section>
      </div>
      <ChatPreview p={p} />
    </div>
  );
}

/** A small drawing of a turn that follows the switches. */
function ChatPreview({ p }: { p: ChatPrefs }) {
  return (
    <div className={`cs-prev${p.dense ? ' dense' : ''}`} aria-hidden="true">
      <div className="cs-prev-h">
        <span className="hf-label">Preview</span>
        <span className="hf-label">as you have it</span>
      </div>
      <div className="cs-prev-b">
        {p.now && (
          <div className="cs-now">
            <span className="cs-now-l">Reading ReachOnboarding.tsx</span>
            <span className="cs-ro">0:42</span>
          </div>
        )}
        <div className="cs-you">
          <span>Tighten the empty-state copy</span>
          {p.times && <span className="cs-ro">11:40</span>}
        </div>
        <div className="cs-tool"><i /> <span className="cs-k">read</span> src/reach/ReachOnboarding.tsx</div>
        <div className="cs-tool"><i /> <span className="cs-k">update</span> src/reach/ReachOnboarding.tsx</div>
        <div className={`cs-diff ${p.layout}`}>
          <div className="del">- title: &apos;Launch your first campaign blast to every customer&apos;</div>
          <div className="add">+ title: &apos;Your first text is one tap away.&apos;</div>
        </div>
        <div className={`cs-code${p.wrap ? '' : ' nowrap'}`}>const subtitle = &apos;Reach every customer from one dashboard, every campaign, every store, every day.&apos;;</div>
        {p.times && (
          <div className="cs-turn">
            <span className="hf-label">baked</span> <span className="cs-ro">9s</span>
          </div>
        )}
        <div className="cs-prompt">
          <span>Message Reach phase 2 copy</span>
          {p.vim && <span className="cs-vim">-- INSERT --</span>}
        </div>
      </div>
      {p.follow && <div className="cs-follow">Following edits: files open beside the chat</div>}
    </div>
  );
}

/** When a session's account runs out: the order it moves to the next one in (docs/systems/accounts-and-limits.md). */
function SwitchOrder({ L }: { L: LanesWire }) {
  const order = L.switchOrder?.length ? L.switchOrder : L.accounts.map((a) => a.id);
  const off = L.switchOff ?? [];
  const name = (id: string) => shortAccount(L.accounts.find((a) => a.id === id)?.label ?? id);
  if (L.accounts.length < 2) return null;
  const move = (i: number, d: number) => {
    const next = [...order];
    const [x] = next.splice(i, 1);
    next.splice(Math.max(0, Math.min(next.length, i + d)), 0, x);
    window.quill.setSwitchPlan(next, off);
  };
  const toggle = (id: string) => window.quill.setSwitchPlan(order, off.includes(id) ? off.filter((x) => x !== id) : [...off, id]);
  return (
    <div className="acct-switch" data-label="Runs out">
      <span className="lbl">When an account runs out</span>
      <div className="hint-small">
        A session that hits a usage limit moves to the first account below that is ticked and has room, and carries on. If none has room, it waits for the
        reset.
      </div>
      {order.map((id, i) => {
        const lim = L.limitsByAccount[id];
        const on = !off.includes(id);
        return (
          <div key={id} className={`acct-srow${on ? '' : ' off'}`}>
            <span className="acct-sn">{i + 1}</span>
            <label className="acct-sl">
              <input type="checkbox" checked={on} onChange={() => toggle(id)} />
              <span>{name(id)}</span>
            </label>
            <span className="acct-sp">
              5h {lim?.five_hour ? `${Math.round(lim.five_hour.pct)}%` : 'n/a'} · week {lim?.seven_day ? `${Math.round(lim.seven_day.pct)}%` : 'n/a'}
            </span>
            <button className="btn ghost" disabled={i === 0} aria-label={`Move ${name(id)} up`} onClick={() => move(i, -1)}>
              Up
            </button>
            <button className="btn ghost" disabled={i === order.length - 1} aria-label={`Move ${name(id)} down`} onClick={() => move(i, 1)}>
              Down
            </button>
          </div>
        );
      })}
    </div>
  );
}

