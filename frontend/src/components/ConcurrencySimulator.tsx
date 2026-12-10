import { Loader2, Zap } from 'lucide-react';
import { useState } from 'react';
import { lockAs } from '../lib/api';
import { generateUuid } from '../lib/clientId';
import type { Seat } from '../types';

type Outcome = 'pending' | 'won' | 'conflict' | 'error';

interface Summary {
  seat: string;
  won: number;
  conflict: number;
  error: number;
  ms: number;
}

interface Props {
  eventId: string;
  seats: Seat[];
  selectedIds: Set<string>;
  onFinished: () => void;
}

const DOT: Record<Outcome, string> = {
  pending: 'bg-slate-600 animate-pulse',
  won: 'bg-emerald-400 ring-2 ring-emerald-200 scale-125',
  conflict: 'bg-rose-500/70',
  error: 'bg-amber-500',
};

export function ConcurrencySimulator({ eventId, seats, selectedIds, onFinished }: Props) {
  const [count, setCount] = useState(100);
  const [running, setRunning] = useState(false);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const run = async (): Promise<void> => {
    const available = seats.filter((s) => s.status === 'AVAILABLE');
    const target = available.find((s) => selectedIds.has(s.id)) ?? available[Math.floor(Math.random() * available.length)];
    if (!target) {
      setMessage('No hay asientos disponibles. Usa "Reiniciar demo".');
      return;
    }

    setMessage(null);
    setSummary(null);
    setRunning(true);
    setOutcomes(Array.from({ length: count }, (): Outcome => 'pending'));
    const startedAt = performance.now();

    // N clientes distintos (UUID propio cada uno) atacan el mismo asiento a la vez
    const results = await Promise.all(
      Array.from({ length: count }, async (_, i): Promise<Outcome> => {
        const res = await lockAs(generateUuid(), eventId, [target.id]);
        const outcome: Outcome = res.status === 201 ? 'won' : res.status === 409 ? 'conflict' : 'error';
        setOutcomes((prev) => {
          const next = prev.slice();
          next[i] = outcome;
          return next;
        });
        return outcome;
      }),
    );

    setSummary({
      seat: target.label,
      won: results.filter((r) => r === 'won').length,
      conflict: results.filter((r) => r === 'conflict').length,
      error: results.filter((r) => r === 'error').length,
      ms: Math.round(performance.now() - startedAt),
    });
    setRunning(false);
    onFinished();
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-300">
        <Zap size={16} className="text-yellow-300" /> Simular tráfico concurrente
      </h2>
      <p className="mt-2 text-xs text-slate-400">
        Dispara N clientes distintos en paralelo contra el mismo asiento (el seleccionado o uno al azar). Solo uno
        debe ganar; el resto recibe <code className="text-slate-300">409 Conflict</code>.
      </p>

      <div className="mt-3 flex items-center gap-2">
        <select
          value={count}
          disabled={running}
          onChange={(e) => setCount(Number(e.target.value))}
          className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-sm"
        >
          {[10, 50, 100, 200].map((n) => (
            <option key={n} value={n}>
              {n} peticiones
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={running}
          onClick={() => void run()}
          className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-yellow-400 px-3 py-2 text-sm font-semibold text-slate-900 transition hover:bg-yellow-300 disabled:opacity-60"
        >
          {running ? <Loader2 size={16} className="animate-spin" /> : <Zap size={16} />}
          {running ? 'Disparando…' : 'Simular tráfico concurrente'}
        </button>
      </div>

      {message && <p className="mt-3 text-xs text-amber-300">{message}</p>}

      {outcomes.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1">
          {outcomes.map((o, i) => (
            <span key={i} className={`inline-block h-2.5 w-2.5 rounded-sm transition ${DOT[o]}`} />
          ))}
        </div>
      )}

      {summary && (
        <div className="mt-4 space-y-2 text-sm">
          <div className="grid grid-cols-3 gap-2 text-center">
            <Stat label="Éxito (201)" value={summary.won} tone="text-emerald-300" />
            <Stat label="Conflicto (409)" value={summary.conflict} tone="text-rose-300" />
            <Stat label="Otros" value={summary.error} tone="text-amber-300" />
          </div>
          <p className={summary.won === 1 ? 'text-emerald-300' : 'text-rose-300'}>
            {summary.won === 1
              ? `Sin overbooking: el asiento ${summary.seat} fue asignado exactamente una vez.`
              : `Resultado inesperado en ${summary.seat}: ${summary.won} reservas exitosas.`}{' '}
            <span className="text-slate-500">({summary.ms} ms)</span>
          </p>
        </div>
      )}
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-lg bg-slate-950 py-2">
      <div className={`text-2xl font-bold tabular-nums ${tone}`}>{value}</div>
      <div className="text-[11px] text-slate-400">{label}</div>
    </div>
  );
}
