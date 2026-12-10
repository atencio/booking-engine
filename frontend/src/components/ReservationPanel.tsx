import { AlertTriangle, Check, Clock, Loader2, Ticket, X } from 'lucide-react';
import { formatClock, formatMoney } from '../lib/format';
import type { Busy, Seat } from '../types';

const TTL_MS = 5 * 60 * 1000;

interface ReservationPanelProps {
  selectedSeats: Seat[];
  reservationSeats: Seat[];
  remainingMs: number | null;
  busy: Busy;
  maxSeats: number;
  onLock: () => void;
  onClear: () => void;
  onConfirm: () => void;
  onCancel: () => void;
}

const sum = (seats: Seat[]) => seats.reduce((acc, s) => acc + s.priceCents, 0);

export function ReservationPanel(props: ReservationPanelProps) {
  const { selectedSeats, reservationSeats, remainingMs, busy, maxSeats } = props;
  const hasActive = reservationSeats.length > 0 && remainingMs !== null;
  const working = busy !== null;

  if (hasActive) {
    const progress = Math.min(1, remainingMs / TTL_MS);
    const urgent = remainingMs < 60_000;
    return (
      <section className="rounded-xl border border-amber-400/40 bg-slate-900 p-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-amber-300">
          <Clock size={16} /> Reserva activa
        </h2>

        <div className={`mt-3 text-5xl font-bold tabular-nums ${urgent ? 'text-rose-400' : 'text-amber-300'}`}>
          {formatClock(remainingMs)}
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded bg-slate-800">
          <div
            className={`h-full transition-all ${urgent ? 'bg-rose-500' : 'bg-amber-400'}`}
            style={{ width: `${progress * 100}%` }}
          />
        </div>

        <ul className="mt-4 flex flex-wrap gap-2">
          {reservationSeats.map((s) => (
            <li key={s.id} className="rounded bg-amber-400/15 px-2 py-1 text-xs font-medium text-amber-200">
              {s.label} · {formatMoney(s.priceCents)}
            </li>
          ))}
        </ul>

        <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3">
          <span className="text-sm text-slate-400">Total</span>
          <span className="text-xl font-bold">{formatMoney(sum(reservationSeats))}</span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={working}
            onClick={props.onConfirm}
            className="flex items-center justify-center gap-2 rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {busy === 'confirm' ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />}
            Confirmar compra
          </button>
          <button
            type="button"
            disabled={working}
            onClick={props.onCancel}
            className="flex items-center justify-center gap-2 rounded-lg border border-slate-600 px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
          >
            {busy === 'release' ? <Loader2 size={16} className="animate-spin" /> : <X size={16} />}
            Cancelar reserva
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-300">
        <Ticket size={16} /> Tu selección
      </h2>

      {selectedSeats.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">
          Haz clic en los asientos verdes para seleccionarlos (máx. {maxSeats}) y luego bloquéalos durante 5 minutos.
        </p>
      ) : (
        <>
          <ul className="mt-3 flex flex-wrap gap-2">
            {selectedSeats.map((s) => (
              <li key={s.id} className="rounded bg-sky-500/15 px-2 py-1 text-xs font-medium text-sky-200">
                {s.label} · {formatMoney(s.priceCents)}
              </li>
            ))}
          </ul>
          <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3">
            <span className="text-sm text-slate-400">Total</span>
            <span className="text-xl font-bold">{formatMoney(sum(selectedSeats))}</span>
          </div>
          <div className="mt-4 grid grid-cols-[1fr_auto] gap-2">
            <button
              type="button"
              disabled={working}
              onClick={props.onLock}
              className="flex items-center justify-center gap-2 rounded-lg bg-sky-500 px-3 py-2 text-sm font-semibold text-white transition hover:bg-sky-400 disabled:opacity-50"
            >
              {busy === 'lock' ? <Loader2 size={16} className="animate-spin" /> : <Clock size={16} />}
              Bloquear {selectedSeats.length} asiento{selectedSeats.length > 1 ? 's' : ''} por 5 min
            </button>
            <button
              type="button"
              disabled={working}
              onClick={props.onClear}
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"
            >
              Limpiar
            </button>
          </div>
        </>
      )}

      {remainingMs === 0 && (
        <p className="mt-3 flex items-center gap-2 text-xs text-amber-300">
          <AlertTriangle size={14} /> Tu última reserva expiró.
        </p>
      )}
    </section>
  );
}
