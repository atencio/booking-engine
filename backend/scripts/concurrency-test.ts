/**
 * Prueba de carrera contra la API real.
 *   Escenario 1: N peticiones simultáneas por el MISMO asiento  => exactamente 1 x 201, el resto 409.
 *   Escenario 2: peticiones solapadas con orden inverso [X,Y] / [Y,X] => 1 x 201, sin 5xx (sin deadlocks).
 * Uso: npm run test:race   (CONCURRENCY=200 API_URL=http://localhost:3000/api/v1 npm run test:race)
 */
import { randomUUID } from 'node:crypto';

const API = process.env.API_URL ?? 'http://localhost:3000/api/v1';
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 100);

interface Seat {
  id: string;
  label: string;
  status: 'AVAILABLE' | 'LOCKED' | 'CONFIRMED';
}
interface SeatMap {
  seats: Seat[];
}
interface EventSummary {
  id: string;
  name: string;
}
interface ApiResult<T> {
  status: number;
  body: T;
}

async function call<T>(path: string, clientId: string, init: RequestInit = {}): Promise<ApiResult<T>> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId },
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
}

function tally(statuses: number[]): Record<string, number> {
  return statuses.reduce<Record<string, number>>((acc, s) => {
    acc[String(s)] = (acc[String(s)] ?? 0) + 1;
    return acc;
  }, {});
}

async function main(): Promise<void> {
  const observer = randomUUID();
  const events = await call<EventSummary[]>('/events', observer);
  const event = events.body[0];
  if (!event) throw new Error('No hay eventos: ejecuta el seeder');

  const map = await call<SeatMap>(`/events/${event.id}`, observer);
  const free = map.body.seats.filter((s) => s.status === 'AVAILABLE');
  if (free.length < 3) throw new Error('Se necesitan >= 3 asientos libres (usa POST /events/:id/reset)');
  const [target, x, y] = free as [Seat, Seat, Seat];

  // --- Escenario 1
  console.log(`\n[1] ${CONCURRENCY} peticiones simultáneas por el asiento ${target.label}`);
  const t0 = performance.now();
  const r1 = await Promise.all(
    Array.from({ length: CONCURRENCY }, () =>
      call(`/reservations/lock`, randomUUID(), {
        method: 'POST',
        body: JSON.stringify({ eventId: event.id, seatIds: [target.id] }),
      }),
    ),
  );
  const s1 = tally(r1.map((r) => r.status));
  console.log(`    resultados: ${JSON.stringify(s1)}  (${(performance.now() - t0).toFixed(0)} ms)`);

  // --- Escenario 2
  const half = Math.floor(CONCURRENCY / 2);
  console.log(`\n[2] ${CONCURRENCY} peticiones solapadas [${x.label},${y.label}] vs [${y.label},${x.label}]`);
  const r2 = await Promise.all(
    Array.from({ length: CONCURRENCY }, (_, i) =>
      call(`/reservations/lock`, randomUUID(), {
        method: 'POST',
        body: JSON.stringify({ eventId: event.id, seatIds: i < half ? [x.id, y.id] : [y.id, x.id] }),
      }),
    ),
  );
  const s2 = tally(r2.map((r) => r.status));
  console.log(`    resultados: ${JSON.stringify(s2)}`);

  // --- Verificación
  const after = await call<SeatMap>(`/events/${event.id}`, observer);
  const lockedCount = after.body.seats.filter((s) => [target.id, x.id, y.id].includes(s.id) && s.status === 'LOCKED').length;

  const checks: [string, boolean][] = [
    ['Escenario 1: exactamente 1 reserva exitosa (201)', s1['201'] === 1],
    ['Escenario 1: el resto recibió 409', s1['409'] === CONCURRENCY - 1],
    ['Escenario 2: exactamente 1 reserva exitosa (201)', s2['201'] === 1],
    ['Escenario 2: ninguna respuesta 5xx (sin deadlocks)', !Object.keys(s2).some((k) => k.startsWith('5'))],
    ['Estado final: 3 asientos LOCKED (sin overbooking)', lockedCount === 3],
  ];
  console.log('');
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
