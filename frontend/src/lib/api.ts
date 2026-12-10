import type { ApiErrorBody, EventSummary, ReservationView, SeatMapResponse } from '../types';
import { getClientId } from './clientId';

const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:3000/api/v1';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: ApiErrorBody,
  ) {
    super(body.message);
  }
}

export function describeError(e: unknown): string {
  if (e instanceof ApiError) return e.body.message;
  if (e instanceof Error) return e.message;
  return 'Error inesperado';
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: {
        'X-Client-Id': getClientId(),
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    throw new ApiError(0, { statusCode: 0, code: 'NETWORK_ERROR', message: 'No se pudo contactar con el servidor' });
  }

  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const json: unknown = text ? JSON.parse(text) : undefined;

  if (!res.ok) {
    throw new ApiError(
      res.status,
      (json as ApiErrorBody | undefined) ?? { statusCode: res.status, code: 'UNKNOWN', message: res.statusText },
    );
  }
  return json as T;
}

export const api = {
  listEvents: () => request<EventSummary[]>('/events'),
  getSeatMap: (eventId: string) => request<SeatMapResponse>(`/events/${eventId}`),
  lockSeats: (eventId: string, seatIds: string[]) =>
    request<ReservationView>('/reservations/lock', { method: 'POST', body: JSON.stringify({ eventId, seatIds }) }),
  confirm: (reservationId: string) =>
    request<ReservationView>(`/reservations/${reservationId}/confirm`, { method: 'POST' }),
  release: (reservationId: string) => request<void>(`/reservations/${reservationId}`, { method: 'DELETE' }),
  reset: (eventId: string) => request<{ ok: true }>(`/events/${eventId}/reset`, { method: 'POST' }),
};

/** Intento de bloqueo con un clientId arbitrario; nunca lanza (para el simulador de tráfico). */
export async function lockAs(
  clientId: string,
  eventId: string,
  seatIds: string[],
): Promise<{ status: number; code?: string }> {
  try {
    const res = await fetch(`${BASE}/reservations/lock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId },
      body: JSON.stringify({ eventId, seatIds }),
    });
    let code: string | undefined;
    try {
      code = ((await res.json()) as ApiErrorBody).code;
    } catch {
      /* respuesta sin cuerpo JSON */
    }
    return { status: res.status, code };
  } catch {
    return { status: 0, code: 'NETWORK_ERROR' };
  }
}
