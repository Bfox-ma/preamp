// A project of yours (docs/systems/projects.md, src/main/userprojects.ts), from the sidebar: right-click it. A rack
// menu (design P1, RackMenu.tsx): New session here, Name (Enter or closing the menu keeps it), Note (a few lines
// of your own), Folders (the first is where its new sessions start; a project can have none), the agent its new
// sessions run on, the check command (.claude/project.json in the first folder), Colour, Display (its sessions' panes only), Move up / down,
// Delete (its sessions stay open, in Unsorted). Projects are yours, not the repo's: nothing here touches git, and the
// GitHub account still follows each session's folder. The colours are the sessions' tab colours.
import { useEffect, useRef, useState } from 'react';
import { TAB_COLORS } from './SessionMenu';
import { MenuGroup, MenuItem, RackMenu } from './RackMenu';
import { GithubGroup } from './GitHub';
import { FIXED_LOOK, PALETTES } from './Themes';
import type { GithubWire, UserProject } from '../../main/index';

const ENGINES = [['claude', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity']] as const;

export type ProjectMenuAt = { project: UserProject; index: number; count: number; x: number; y: number };

const short = (p: string) => p.replace(/\\/g, '/').split('/').filter(Boolean).slice(-2).join('/');

export function ProjectMenu({ at, gh, order, onClose }: { at: ProjectMenuAt; gh?: GithubWire; order: string[]; onClose: () => void }) {
  const p = at.project;
  const [name, setName] = useState(p.name);
  const [notes, setNotes] = useState(p.notes ?? '');
  /** The check command in the first folder's .claude/project.json; undefined until read, null with no folder. */
  const [check, setCheck] = useState<string | null>();
  const checkWas = useRef('');
  const folder = p.folders[0];
  useEffect(() => {
    let on = true;
    void window.quill.projectCheck(p.id).then((r) => {
      if (!on) return;
      checkWas.current = r?.check ?? '';
      setCheck(r ? r.check : null);
    });
    return () => void (on = false);
  }, [p.id, folder]);
  const kept = useRef(false);
  // Name, note and check are kept once, on Enter or when the menu closes any other way.
  const keep = () => {
    if (kept.current) return;
    kept.current = true;
    const patch: Partial<UserProject> = {};
    if (name.trim() && name.trim() !== p.name) patch.name = name.trim();
    if (notes.trim() !== (p.notes ?? '').trim()) patch.notes = notes;
    if (Object.keys(patch).length) window.quill.projectEdit(p.id, patch);
    if (typeof check === 'string' && check.trim() !== checkWas.current) window.quill.setProjectCheck(p.id, check);
  };
  const close = () => (keep(), onClose());
  const color = (c: string | null) => (window.quill.projectEdit(p.id, { color: c ?? '' }), close());
  const move = (d: -1 | 1) => {
    const ids = [...order];
    const i = ids.indexOf(p.id);
    if (i < 0 || i + d < 0 || i + d >= ids.length) return;
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    window.quill.projectOrder(ids);
    close();
  };
  const addFolder = async () => {
    const dir = await window.quill.chooseFolder(p.folders[0]);
    if (dir) window.quill.projectEdit(p.id, { folders: [...p.folders, dir] });
  };
  return (
    <RackMenu at={at} name={name || p.name} lamp={p.color} label={`${p.name}: name, note, folders, colour`} onClose={close}>
      <MenuItem icon="plus" label="New session here" title={folder} onClick={() => (close(), window.quill.newLaneInProject(p.id))} />
      <MenuGroup label="Name" />
      <input
        className="rk-in"
        value={name}
        maxLength={80}
        aria-label="Project name"
        onChange={(e) => setName(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') return;
          e.stopPropagation();
          if (e.key === 'Enter') close();
        }}
      />
      <MenuGroup label="Note" />
      <textarea
        className="rk-in rk-notes"
        value={notes}
        rows={3}
        maxLength={2000}
        placeholder="A few words for yourself"
        aria-label="Project note"
        onChange={(e) => setNotes(e.currentTarget.value)}
        onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
      />
      <MenuGroup label="Folders" />
      {p.folders.length === 0 && <div className="rk-note">None: its new sessions start with no folder</div>}
      {p.folders.map((f, i) => (
        <div key={f} className="rk-fold" title={f}>
          <span className="rk-fold-n">{short(f)}</span>
          {i === 0 && p.folders.length > 1 && <span className="rk-fold-k">new sessions start here</span>}
          <button className="rk-fold-x" aria-label={`Remove ${f} from the project`} title="Remove it from the project (the folder stays on disk)" onClick={() => window.quill.projectEdit(p.id, { folders: p.folders.filter((x) => x !== f) })}>
            remove
          </button>
        </div>
      ))}
      <MenuItem icon="plus" label="Add a folder…" onClick={() => void addFolder()} />
      <MenuGroup label="New sessions run on" />
      <div className="rk-seg" role="radiogroup" aria-label="New sessions run on">
        {ENGINES.map(([k, label]) => (
          <button key={k} role="radio" aria-checked={(p.engine ?? 'claude') === k} onClick={() => window.quill.projectEdit(p.id, { engine: k })}>
            {label}
          </button>
        ))}
      </div>
      {folder && typeof check === 'string' && (
        <>
          <MenuGroup label="Check command" />
          <input
            className="rk-in"
            value={check}
            maxLength={500}
            spellCheck={false}
            placeholder="npm run check"
            title={`Must pass for work here to count as done. Kept in ${short(folder)}/.claude/project.json`}
            aria-label="Check command"
            onChange={(e) => setCheck(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') return;
              e.stopPropagation();
              if (e.key === 'Enter') close();
            }}
          />
        </>
      )}
      <MenuGroup label="Colour" />
      <div className="rk-sw">
        {TAB_COLORS.slice(0, 12).map((c) => (
          <button key={c.hex} className={`rk-c${p.color?.toLowerCase() === c.hex ? ' on' : ''}`} style={{ background: c.hex }} title={c.name} aria-label={c.name} onClick={() => color(c.hex)} />
        ))}
        <button className={`rk-c none${p.color ? '' : ' on'}`} title="No colour" aria-label="No colour" onClick={() => color(null)} />
      </div>
      {!FIXED_LOOK && <MenuGroup label="Display" />}
      {!FIXED_LOOK && <select
        className="rk-in"
        value={p.display ?? ''}
        aria-label="Display"
        title="The readout and state colours of its sessions and their Details"
        onChange={(e) => window.quill.projectEdit(p.id, { display: (e.currentTarget.value || undefined) as UserProject['display'] })}
        onKeyDown={(e) => e.key !== 'Escape' && e.stopPropagation()}
      >
        <option value="">Follow app</option>
        {PALETTES.map((d) => (
          <option key={d.id} value={d.id}>
            {d.label}
          </option>
        ))}
      </select>}
      {p.folders[0] && <GithubGroup gh={gh} root={p.folders[0]} onPicked={close} />}
      <MenuGroup />
      {at.index > 0 && <MenuItem icon="chevron-up" label="Move up" onClick={() => move(-1)} />}
      {at.index < at.count - 1 && <MenuItem icon="chevron-down" label="Move down" onClick={() => move(1)} />}
      <MenuItem icon="close" tone="bad" label="Delete the project" title="Its sessions stay open, in Unsorted" onClick={() => ((kept.current = true), window.quill.projectDrop(p.id), onClose())} />
    </RackMenu>
  );
}
