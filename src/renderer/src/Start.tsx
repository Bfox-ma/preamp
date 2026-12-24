import React from 'react';
import type { ModelSuccessor } from '../../main/index';
import { Home } from './Home';

/* What a blank session shows (docs/systems/projects.md): the start screen (`Home`, one screen wherever the session
 * is) and the model-successor notice (`SuccessorNotice`). */
export function Start({ successor, ...p }: Omit<React.ComponentProps<typeof Home>, 'successor'> & { successor?: ModelSuccessor }) {
  return <Home {...p} successor={successor && <SuccessorNotice n={successor} />} />;
}

/**
 * The CLI's startup announcement for a pinned default model with a newer one in its family (claude.exe 2.1.325
 * Rd): '{from} is your default model.' dim, then 'Press `ctrl+y` to make `{to}` your default.' with the
 * back-quoted parts in the permission colour. The rollout's own words replace these when it sends some.
 */
function SuccessorNotice({ n }: { n: ModelSuccessor }) {
  const fill = (t: string) => t.replaceAll('{from}', n.fromLabel).replaceAll('{key}', 'ctrl+y').replaceAll('{to}', `\`${n.toLabel}\``);
  const lead = fill(n.lead ?? '{from} is your default model.').replaceAll('`', '');
  const text = fill(n.text ?? 'Press `{key}` to make {to} your default.').split(/(`[^`]+`)/);
  return (
    <div className="cli-successor">
      <span className="dim">{lead}</span>{' '}
      {text.map((t, i) => (t.startsWith('`') ? <span key={i} className="cli-successor-key">{t.slice(1, -1)}</span> : <React.Fragment key={i}>{t}</React.Fragment>))}
    </div>
  );
}
