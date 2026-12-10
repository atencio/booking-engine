import { useMemo } from 'react';
import { formatMoney } from '../lib/format';
import type { Seat } from '../types';

export type SeatVisual = 'available' | 'selected' | 'mine' | 'other' | 'confirmed';

const STYLES: Record<SeatVisual, string> = {
  available: 'bg-emerald-500 text-white hover:bg-emerald-400 cursor-pointer',
  selected: 'bg-sky-500 text-white ring-2 ring-sky-200 cursor-pointer',
  mine: 'bg-amber-400 text-slate-900 ring-2 ring-amber-200 cursor-default',
  other: 'bg-rose-600/80 text-rose-100 cursor-not-allowed',
  confirmed: 'bg-slate-600 text-slate-300 cursor-not-allowed',
};

const LABELS: Record<SeatVisual, string> = {
  available: 'Disponible',
  selected: 'Seleccionado',
  mine: 'Bloqueado por ti',
  other: 'Bloqueado por otro',
  confirmed: 'Confirmado',
};

export function seatVisual(seat: Seat, selected: boolean, hasActiveReservation: boolean): SeatVisual {
  if (seat.status === 'CONFIRMED') return 'confirmed';
  if (seat.status === 'LOCKED') return seat.mine && hasActiveReservation ? 'mine' : 'other';
  return selected ? 'selected' : 'available';
}

interface SeatGridProps {
  seats: Seat[];
  selectedIds: Set<string>;
  hasActiveReservation: boolean;
  disabled: boolean;
  onToggle: (seatId: string) => void;
}

export function SeatGrid({ seats, selectedIds, hasActiveReservation, disabled, onToggle }: SeatGridProps) {
  const rows = useMemo(() => {
    const map = new Map<string, Seat[]>();
    for (const seat of seats) {
      const list = map.get(seat.row);
      if (list) list.push(seat);
      else map.set(seat.row, [seat]);
    }
    return [...map.entries()];
  }, [seats]);

  return (
    <div>
      <div className="mx-auto mb-6 w-3/4 rounded-b-full bg-gradient-to-b from-slate-600 to-slate-800 py-2 text-center text-xs font-semibold tracking-[0.4em] text-slate-300">
        ESCENARIO
      </div>

      {rows.map(([row, list]) => (
        <div key={row} className="mb-2 flex items-center justify-center gap-2">
          <span className="w-5 text-right text-xs font-semibold text-slate-400">{row}</span>
          <div className="flex gap-1.5">
            {list.map((seat) => {
              const visual = seatVisual(seat, selectedIds.has(seat.id), hasActiveReservation);
              const clickable = !disabled && (visual === 'available' || visual === 'selected');
              return (
                <button
                  key={seat.id}
                  type="button"
                  disabled={!clickable}
                  onClick={() => onToggle(seat.id)}
                  aria-pressed={visual === 'selected'}
                  title={`${seat.label} · ${seat.tier} · ${formatMoney(seat.priceCents)} · ${LABELS[visual]}${seat.mine && visual === 'confirmed' ? ' (tuyo)' : ''}`}
                  className={`h-9 w-9 rounded-md text-xs font-semibold transition ${STYLES[visual]} ${
                    seat.mine && visual === 'confirmed' ? 'ring-2 ring-emerald-300' : ''
                  }`}
                >
                  {seat.number}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Legend({ seats }: { seats: Seat[] }) {
  const tiers = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of seats) map.set(s.tier, s.priceCents);
    return [...map.entries()];
  }, [seats]);

  return (
    <div className="mt-6 space-y-3 border-t border-slate-800 pt-4">
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-slate-300">
        {(Object.keys(STYLES) as SeatVisual[]).map((v) => (
          <span key={v} className="flex items-center gap-1.5">
            <span className={`inline-block h-4 w-4 rounded ${STYLES[v].split(' ').filter((c) => c.startsWith('bg-') || c.startsWith('ring')).join(' ')}`} />
            {LABELS[v]}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-slate-400">
        {tiers.map(([tier, price]) => (
          <span key={tier}>
            {tier}: <strong className="text-slate-200">{formatMoney(price)}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}
