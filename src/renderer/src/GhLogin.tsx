// Add a GitHub account in the app (2026-12-17): a dialog with a small terminal running `gh auth login --web` in main
// (ghLoginStart). gh shows a one-time code and opens the browser on Enter; when it exits, main reads the accounts again
// and says which login came back. Opened from anywhere with openGhLogin(root): a project's picker passes its root, and
// the new login becomes that project's account. openAgentLogin('codex' | 'antigravity') runs `codex login` or
// `agy login` in the same dialog (Settings > Accounts).
import React, { useEffect, useRef, useState } from 'react';
import { termTheme } from './Themes';
import { Modal, ModalClose } from './ui';

const EVENT = 'quill:gh-login';

/** Open the dialog; with a project root, a login that comes back is picked for that project. */
export const openGhLogin = (root?: string) => window.dispatchEvent(new CustomEvent(EVENT, { detail: { root } }));
/** Sign in to Codex or Antigravity: their own CLI's login in the same terminal dialog. */
export const openAgentLogin = (kind: Kind) => window.dispatchEvent(new CustomEvent(EVENT, { detail: { kind } }));
type Kind = 'codex' | 'antigravity';
const WORDS: Record<Kind, { title: string; note: string; wait: string }> = {
  codex: { title: 'Sign in to Codex', note: 'codex login opens your browser to sign in with ChatGPT. Codex keeps its login, as it does in any terminal.', wait: 'Waiting for codex' },
  antigravity: { title: 'Sign in to Antigravity', note: 'agy login signs in with your Google account in the browser. agy keeps its login, as it does in any terminal.', wait: 'Waiting for agy' },
};

type Result = { ok: boolean; login?: string; added?: boolean; error?: string };

function GhLoginDialog({ root, kind, onClose }: { root?: string; kind?: Kind; onClose: () => void }) {
  const w = kind ? WORDS[kind] : undefined;
  const host = useRef<HTMLDivElement>(null);
  const [run, setRun] = useState(0);
  const [res, setRes] = useState<Result>();
  useEffect(() => {
    if (!host.current) return;
    let term: import('@xterm/xterm').Terminal | undefined;
    let off = () => {};
    let gone = false;
    setRes(undefined);
    void import('@xterm/xterm').then(({ Terminal }) => {
      if (gone || !host.current) return;
      const mono = getComputedStyle(host.current).getPropertyValue('--mono').trim() || 'Consolas, monospace';
      term = new Terminal({ fontFamily: mono, fontSize: 12, rows: 12, cols: 92, theme: termTheme(host.current) });
      term.open(host.current);
      term.onData((d) => window.quill.ghLoginInput(d));
      off = window.quill.onGhLogin(
        (d) => term?.write(d),
        (r) => {
          setRes(r);
          if (r.ok && r.login && root && !kind) window.quill.setGithubAccount(root, r.login);
        },
      );
      window.quill.ghLoginStart(term.cols, term.rows, kind);
      term.focus();
    });
    return () => {
      gone = true;
      off();
      window.quill.ghLoginStop();
      term?.dispose();
    };
  }, [run]);
  return (
    <Modal label={w?.title ?? 'Add a GitHub account'} onClose={onClose} className="ghl-win">
      <div className="modal-head">
        <h2>{w?.title ?? 'Add a GitHub account'}</h2>
        <ModalClose onClose={onClose} />
      </div>
      <p className="ghl-note">
        {w ? w.note : <>gh signs in through your browser: copy the one-time code, press Enter, and approve it on github.com. Sign in as the account to add (switch accounts on
        github.com first if the browser is signed in as another one). gh keeps the token, as it does in any terminal.</>}
      </p>
      <div ref={host} className="ghl-term" onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()} />
      <div className="modal-actions">
        {res ? (
          <span className={res.ok ? 'ghl-ok' : 'ghl-err'}>
            {res.ok
              ? w
                ? `Signed in to ${res.login}. It is in the account picker now.`
                : `${res.added ? 'Added' : 'Signed in as'} ${res.login}.${root ? ` This project now pushes as ${res.login}.` : ''}`
              : res.error}
          </span>
        ) : (
          <span className="ghl-wait">{w?.wait ?? 'Waiting for gh'}</span>
        )}
        <span className="grow" />
        {res && !res.ok && (
          <button className="btn lg ghost" onClick={() => setRun((n) => n + 1)}>
            Try again
          </button>
        )}
        <button className={`btn lg${res?.ok ? '' : ' ghost'}`} onClick={onClose}>
          {res?.ok ? 'Done' : 'Cancel'}
        </button>
      </div>
    </Modal>
  );
}

/** Mounted once in App: opens the dialog when openGhLogin() is called. */
export function GhLoginHost() {
  const [open, setOpen] = useState<{ root?: string; kind?: Kind }>();
  useEffect(() => {
    const on = (e: Event) => setOpen({ ...(e as CustomEvent<{ root?: string; kind?: Kind }>).detail });
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  return open ? <GhLoginDialog key={open.kind ?? 'gh'} root={open.root} kind={open.kind} onClose={() => setOpen(undefined)} /> : null;
}
