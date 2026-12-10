import { AlertTriangle, CheckCircle2, Info, Loader2, RefreshCw, RotateCcw, XCircle } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { ConcurrencySimulator } from './components/ConcurrencySimulator';
import { ReservationPanel } from './components/ReservationPanel';
import { Legend, SeatGrid } from './components/SeatGrid';
import { useCountdown } from './hooks/useCountdown';
import { useSeatMap } from './hooks/useSeatMap';
import { api, describeError } from './lib/api';
import { getClientId } from './lib/clientId';
import type { Busy, Seat } from './types';

type NoticeKind = 'success' | 'error' | 'warning' | 'info';
interface Notice {
  kind: NoticeKind;
  text: string;
}

const MAX_SEATS = 8;
const EMPTY_SEATS: Seat[] = [];

const TONES: Record<NoticeKind, string> = {
  success: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200',
  error: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
  info: 'border-sky-500/40 bg-sky-500/10 text-sky-200',
};
const ICONS: Record<NoticeKind, typeof Info> = {
  success: CheckCircle2,
  error: XCircle,
  warning: AlertTriangle,
  info: Info,
};

export default function App() {
  const clientId = useMemo(() => getClientId(), []);
  const [eventId, setEventId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const { data, fetchedAt, error, syncing, refresh } = useSeatMap(eventId);

  useEffect(() => {
    api
      .listEvents()
      .then((events) => {
        if (events.length > 0) setEventId(events[0].id);
        else setNotice({ kind: 'warning', text: 'No hay eventos. Ejecuta el seeder del backend.' });
      })
      .catch((e: unknown) => setNotice({ kind: 'error', text: describeError(e) }));
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);

  const seats = data?.seats ?? EMPTY_SEATS;
  const myReservation = data?.myReservation ?? null;
  const hasActive = myReservation !== null;

  const reservationSeats = useMemo(
    () => (hasActive ? seats.filter((s) => s.mine && s.status === 'LOCKED') : EMPTY_SEATS),
    [seats, hasActive],
  );
  const selectedSeats = useMemo(() => seats.filter((s) => selected.has(s.id)), [seats, selected]);
  const confirmedMine = useMemo(() => seats.filter((s) => s.mine && s.status === 'CONFIRMED').length, [seats]);

  // Cuenta regresiva local anclada al tiempo restante calculado por la BD en la última sincronización
  const deadline = myReservation ? fetchedAt + myReservation.remainingMs : null;
  const remaining = useCountdown(deadline);
  const expired = remaining === 0;

  useEffect(() => {
    if (expired) {
      setNotice({ kind: 'warning', text: 'Tu reserva expiró; los asientos serán liberados.' });
      void refresh();
    }
  }, [expired, refresh]);

  // Descarta de la selección los asientos que dejaron de estar disponibles
  useEffect(() => {
    setSelected((prev) => {
      if (prev.size === 0) return prev;
      const ok = new Set(seats.filter((s) => s.status === 'AVAILABLE').map((s) => s.id));
      const next = new Set([...prev].filter((id) => ok.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [seats]);

  const toggle = (seatId: string): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(seatId)) next.delete(seatId);
      else if (next.size >= MAX_SEATS) setNotice({ kind: 'info', text: `Máximo ${MAX_SEATS} asientos por reserva.` });
      else next.add(seatId);
      return next;
    });
  };

  const run = async (kind: Exclude<Busy, null>, action: () => Promise<string>): Promise<void> => {
    setBusy(kind);
    try {
      setNotice({ kind: 'success', text: await action() });
    } catch (e) {
      setNotice({ kind: 'error', text: describeError(e) });
    } finally {
      await refresh();
      setBusy(null);
    }
  };

  const onLock = (): void => {
    if (!eventId) return;
    void run('lock', async () => {
      await api.lockSeats(eventId, [...selected]);
      setSelected(new Set());
      return 'Asientos bloqueados. Tienes 5 minutos para confirmar la compra.';
    });
  };

  const onConfirm = (): void => {
    if (!myReservation) return;
    void run('confirm', async () => {
      await api.confirm(myReservation.id);
      return '¡Compra confirmada! Tus entradas están aseguradas.';
    });
  };

  const onCancel = (): void => {
    if (!myReservation) return;
    void run('release', async () => {
      await api.release(myReservation.id);
      return 'Reserva cancelada; los asientos volvieron a estar disponibles.';
    });
  };

  const onReset = (): void => {
    if (!eventId || !window.confirm('Esto libera todos los asientos y borra las reservas del evento. ¿Continuar?')) return;
    void run('reset', async () => {
      await api.reset(eventId);
      setSelected(new Set());
      return 'Demo reiniciada: los 50 asientos están disponibles.';
    });
  };

  const NoticeIcon = notice ? ICONS[notice.kind] : Info;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{data?.event.name ?? 'Motor de Reservas'}</h1>
          <p className="text-sm text-slate-400">
            {data ? `${data.event.venue} · ${new Date(data.event.startsAt).toLocaleDateString()}` : 'Cargando evento…'}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            Cliente <code>{clientId.slice(0, 8)}</code> · abre otra pestaña para simular a otro usuario
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {data && (
            <div className="flex gap-3 text-xs text-slate-300">
              <span>Libres <strong className="text-emerald-300">{data.summary.available}</strong></span>
              <span>Bloqueados <strong className="text-rose-300">{data.summary.locked}</strong></span>
              <span>Confirmados <strong className="text-slate-100">{data.summary.confirmed}</strong></span>
              {confirmedMine > 0 && <span>Tuyos <strong className="text-emerald-300">{confirmedMine}</strong></span>}
            </div>
          )}
          <button
            type="button"
            onClick={() => void refresh()}
            className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-800"
            title="Sincronizar estado (polling automático cada 3 s)"
          >
            <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} /> Sincronizar
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={onReset}
            className="flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            {busy === 'reset' ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />} Reiniciar demo
          </button>
        </div>
      </header>

      {notice && (
        <div className={`mb-4 flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${TONES[notice.kind]}`}>
          <NoticeIcon size={16} /> {notice.text}
        </div>
      )}
      {error && !notice && (
        <div className={`mb-4 flex items-center gap-2 rounded-lg border px-4 py-3 text-sm ${TONES.error}`}>
          <XCircle size={16} /> {error}
        </div>
      )}

      <main className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <section className="rounded-xl border border-slate-800 bg-slate-900 p-6">
          {data ? (
            <>
              <SeatGrid
                seats={seats}
                selectedIds={selected}
                hasActiveReservation={hasActive}
                disabled={hasActive || busy !== null}
                onToggle={toggle}
              />
              <Legend seats={seats} />
            </>
          ) : (
            <div className="flex h-64 items-center justify-center text-slate-400">
              <Loader2 className="animate-spin" />
            </div>
          )}
        </section>

        <aside className="space-y-6">
          <ReservationPanel
            selectedSeats={selectedSeats}
            reservationSeats={reservationSeats}
            remainingMs={remaining}
            busy={busy}
            maxSeats={MAX_SEATS}
            onLock={onLock}
            onClear={() => setSelected(new Set())}
            onConfirm={onConfirm}
            onCancel={onCancel}
          />
          {eventId && (
            <ConcurrencySimulator
              eventId={eventId}
              seats={seats}
              selectedIds={selected}
              onFinished={() => void refresh()}
            />
          )}
        </aside>
      </main>
    </div>
  );
}
