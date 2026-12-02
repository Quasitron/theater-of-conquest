import type { PlayerView, Unit } from '../engine';
import { visibleButtons } from './actions';
import type { ActionId } from './keys';
import { blur } from './blur';

export const ACTION_LABELS: Record<ActionId, { label: string; key: string }> = {
  next: { label: 'Next', key: 'N' },
  skip: { label: 'Standby', key: 'Space' },
  hold: { label: 'Hold Position', key: 'Tab' },
  sentry: { label: 'Sentry', key: 'S' },
  pickup: { label: 'Wait for Pickup', key: 'B' },
  repair: { label: 'Repair', key: 'R' },
  moveTo: { label: 'Move To', key: 'T' },
  escort: { label: 'Escort', key: 'E' },
  ferry: { label: 'Ferry Route', key: 'F' },
  resumeFerry: { label: 'Resume Route', key: 'Y' },
  resumePatrol: { label: 'Resume Patrol', key: 'K' },
  airbase: { label: 'Build Airbase', key: 'A' },
  sabotage: { label: 'Sabotage Production', key: 'G' },
  hurt: { label: 'Damage Garrison', key: 'M' },
  incite: { label: 'Incite Revolt', key: 'V' },
  patrol: { label: 'Patrol', key: 'P' },
  goHome: { label: 'Go Home', key: 'H' },
  explore: { label: 'Explore', key: 'X' },
  hunt: { label: 'Hunt', key: 'W' },
  load: { label: 'Load', key: 'L' },
  unload: { label: 'Unload', key: 'U' },
  clearOrders: { label: 'Clear Orders', key: 'Ins' },
  disband: { label: 'Disband', key: 'Del' },
  center: { label: 'Center', key: 'C' },
  endTurn: { label: 'End Turn', key: 'Enter' },
  info: { label: 'Info', key: 'I' },
  fit: { label: 'Fit', key: 'Z' },
};

export function ActionBar({ view, unit, onAction }: {
  view: PlayerView; unit: Unit; onAction: (id: ActionId) => void;
}) {
  return (
    <div class="actions">
      {visibleButtons(view, unit).map((id) => (
        <button key={id} onClick={(e) => { blur(e); onAction(id); }}>
          {ACTION_LABELS[id].label} ({ACTION_LABELS[id].key})
        </button>
      ))}
    </div>
  );
}
