// GitHub account per project, in the window (docs/systems/projects.md, GitHub; design G1-G4, 2026-12-11): the
// account avatar, the picker group used by the project menu and Details, and what a project pushes as.
import React, { useEffect } from 'react';
import type { GithubWire } from '../../main/index';
import { MenuGroup, MenuItem } from './RackMenu';
import { openGhLogin } from './GhLogin';

type GhAccount = GithubWire['accounts'][number];

/** Work and personal read apart by colour (the account's identity, like the Claude accounts' colours). */
export const ghColor = (a: GhAccount) => (a.kind === 'work' ? 'var(--hf-silver)' : 'var(--ink-2)');
export const ghKey = (root: string) => root.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** The account a project pushes as: its pick, else gh's active account. picked says which. */
export function ghFor(gh: GithubWire | undefined, root: string | undefined): { a?: GhAccount; picked: boolean } {
  if (!gh || !root) return { picked: false };
  const pick = gh.byProject[ghKey(root)];
  const a = gh.accounts.find((x) => x.login === pick);
  return a ? { a, picked: true } : { a: gh.accounts.find((x) => x.active), picked: false };
}

/** The other account that owns this project's repo, when the project pushes as one that does not. */
export function ghMismatch(gh: GithubWire | undefined, root: string | undefined): { owner: string; using: GhAccount; better: GhAccount } | undefined {
  if (!gh || !root) return undefined;
  const owner = gh.owners[ghKey(root)];
  const { a: using } = ghFor(gh, root);
  if (!owner || !using) return undefined;
  const owns = (a: GhAccount) => a.login.toLowerCase() === owner.toLowerCase() || (a.org ?? '').toLowerCase() === owner.toLowerCase();
  if (owns(using)) return undefined;
  const better = gh.accounts.find((a) => a !== using && owns(a));
  return better ? { owner, using, better } : undefined;
}

export function GhAvatar({ a, size = 18, dim }: { a: GhAccount; size?: number; dim?: boolean }) {
  return (
    <span className={`gh-av${dim ? ' dim' : ''}`} style={{ width: size, height: size, background: ghColor(a), fontSize: Math.round(size * 0.42) }} title={`${a.login} · ${a.kind}${a.org ? ` (${a.org})` : ''}`} aria-hidden="true">
      {a.login.replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase()}
    </span>
  );
}

export function GhTag({ a }: { a: GhAccount }) {
  return <span className={`gh-tag ${a.kind}`}>{a.kind}</span>;
}

/** The "GitHub · pushes as" group: every account gh keeps, the project's pick ticked, gh's active one as the default,
 *  and Add a GitHub account. */
export function GithubGroup({ gh, root, onPicked }: { gh: GithubWire | undefined; root: string; onPicked: () => void }) {
  useEffect(() => window.quill.reloadGithub(), []);
  const pick = gh?.byProject[ghKey(root)];
  const pickBy = (login: string | null) => (window.quill.setGithubAccount(root, login), onPicked());
  return (
    <>
      <MenuGroup label="GitHub · pushes as" />
      {(gh?.accounts ?? []).map((a) => (
        <MenuItem
          key={a.login}
          label={
            <span className="gh-row">
              <GhAvatar a={a} />
              <span className="gh-who">
                {a.login}
                <small>
                  {a.kind}
                  {a.org ? ` · ${a.org}` : ''}
                  {a.active && !pick ? ' · gh default' : ''}
                </small>
              </span>
            </span>
          }
          checked={pick ? pick === a.login : a.active}
          onClick={() => pickBy(pick === a.login ? null : a.login)}
          title={pick === a.login ? "Back to gh's active account" : `Sessions in this project push and commit as ${a.login}`}
        />
      ))}
      {!gh?.accounts.length && <div className="rk-note">No GitHub accounts yet: sign in with gh</div>}
      <MenuItem icon="plus" label="Add a GitHub account…" onClick={() => (openGhLogin(root), onPicked())} title="Signs in with gh, in a small terminal here; the new account becomes this project's" />
    </>
  );
}
