import type { EngineKind } from './engine.js';

export const HANDOFF = 'Get to a clean stopping point: finish or safely pause the step you are on and start nothing new. Then write a handoff note: the goal, what is finished, what is in progress for each page or file, decisions made and why, what was tried and failed, and the next steps.';
export const KEEP = 'Keep the handoff note in full. Preserve the goal, decisions and their reasons, each file changed and what changed in it, open tasks, and my preferences and corrections. Drop tool output and file contents that can be read again.';

export function compactCommand(engine: EngineKind): string {
  return engine === 'codex' ? '/compact' : `/compact ${KEEP}`;
}

export type WrapupState = {
  phase: 'idle' | 'queued' | 'handoff' | 'compacting' | 'done' | 'stopped' | 'failed';
  turn?: string;
};

export type WrapupEvent =
  | { type: 'start'; busy: boolean }
  // Correlate turnStarted with the dispatched effect in main; the engine queue can merge prompts.
  | { type: 'turnStarted'; id: string }
  | { type: 'turnEnded'; id: string; outcome: 'ok' | 'stopped' | 'failed' }
  | { type: 'sessionClosed' | 'reset' };

export type WrapupEffect = { type: 'sendHandoff' | 'queueHandoff' | 'sendCompact'; text: string };

export function reduceWrapup(state: WrapupState, event: WrapupEvent, engine: EngineKind): { state: WrapupState; effect?: WrapupEffect } {
  const { phase, turn } = state;
  const active = phase === 'queued' || phase === 'handoff' || phase === 'compacting';
  switch (event.type) {
    case 'start':
      if (active) return { state };
      if (event.busy) return { state: { phase: 'queued' }, effect: { type: 'queueHandoff', text: HANDOFF } };
      return { state: { phase: 'handoff' }, effect: { type: 'sendHandoff', text: HANDOFF } };
    case 'turnStarted':
      if (!active || turn !== undefined) return { state };
      return { state: { phase: phase === 'queued' ? 'handoff' : phase, turn: event.id } };
    case 'turnEnded':
      if (turn !== event.id) return { state };
      if (phase === 'handoff') {
        if (event.outcome !== 'ok') return { state: { phase: event.outcome } };
        return { state: { phase: 'compacting' }, effect: { type: 'sendCompact', text: compactCommand(engine) } };
      }
      if (phase === 'compacting') return { state: { phase: event.outcome === 'ok' ? 'done' : 'failed' } };
      return { state };
    case 'sessionClosed':
    case 'reset':
      return { state: { phase: 'idle' } };
  }
}

export function statusLine(state: WrapupState, engineLabel: string): string {
  switch (state.phase) {
    case 'idle':
    case 'done':
      return '';
    case 'queued':
      return 'Waiting for this step to finish';
    case 'handoff':
      return 'Writing a handoff note';
    case 'compacting':
      return `Compacting with ${engineLabel}`;
    case 'stopped':
      return 'Handoff stopped';
    case 'failed':
      return 'Wrap-up failed';
  }
}
